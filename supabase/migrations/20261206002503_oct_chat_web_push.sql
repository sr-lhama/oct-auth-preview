create table public.oct_chat_push_config (
  singleton boolean primary key default true check (singleton),
  dispatch_token text not null default encode(extensions.gen_random_bytes(32), 'hex'),
  vapid_public_key text,
  vapid_private_key text,
  check ((vapid_public_key is null) = (vapid_private_key is null))
);

insert into public.oct_chat_push_config default values;

create table public.oct_chat_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null unique check (length(endpoint) <= 1200),
  p256dh text not null check (length(p256dh) = 87),
  auth_key text not null check (length(auth_key) = 22),
  last_test_at timestamptz
);

create index oct_chat_push_subscriptions_admin on public.oct_chat_push_subscriptions (admin_id);

create table public.oct_chat_push_jobs (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.oct_chat_push_subscriptions (id) on delete cascade,
  conversation_id uuid not null references public.oct_llama_conversations (id) on delete cascade,
  message_id bigint not null,
  kind text not null check (kind in ('request', 'message')),
  created_at timestamptz not null default now(),
  available_at timestamptz not null default now(),
  attempts integer not null default 0,
  finished_at timestamptz,
  unique (subscription_id, conversation_id, message_id)
);

create index oct_chat_push_jobs_pending on public.oct_chat_push_jobs (available_at) where finished_at is null;
create index oct_chat_push_jobs_conversation on public.oct_chat_push_jobs (conversation_id);

alter table public.oct_chat_push_config enable row level security;
alter table public.oct_chat_push_subscriptions enable row level security;
alter table public.oct_chat_push_jobs enable row level security;
revoke all on public.oct_chat_push_config, public.oct_chat_push_subscriptions, public.oct_chat_push_jobs
  from public, anon, authenticated;
grant select, update on public.oct_chat_push_config to service_role;
grant select, insert, update, delete on public.oct_chat_push_subscriptions to service_role;
grant select, update on public.oct_chat_push_jobs to service_role;

create function private.oct_chat_push_kick()
returns void language plpgsql security invoker set search_path = '' as $$
declare
  signed_at text := floor(extract(epoch from clock_timestamp()))::bigint::text;
  nonce uuid := gen_random_uuid();
begin
  perform net.http_post(
    url := 'https://xemugzorxsmzmuuiidgu.supabase.co/functions/v1/oct-chat-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-OCT-Dispatch', signed_at || '.' || nonce::text || '.' ||
        encode(extensions.hmac(signed_at || '.' || nonce::text, config.dispatch_token, 'sha256'), 'hex')
    ),
    body := '{"action":"dispatch"}'::jsonb,
    timeout_milliseconds := 15000
  )
  from public.oct_chat_push_config config
  where config.vapid_public_key is not null
    and exists (
      select 1 from public.oct_chat_push_jobs job
      where job.finished_at is null and job.attempts < 5
        and job.created_at >= now() - interval '10 minutes'
        and job.available_at <= now()
    );
end;
$$;

create function private.oct_chat_push_enqueue()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  target_conversation uuid;
  target_message bigint;
  event_kind text;
begin
  if tg_table_name = 'oct_llama_messages' then
    if not exists (
      select 1 from public.oct_llama_conversations c
      where c.id = new.conversation_id and c.status = 'human'
    ) then return new; end if;
    target_conversation := new.conversation_id;
    target_message := new.id;
    event_kind := 'message';
  else
    target_conversation := new.id;
    select coalesce(max(m.id), 0) into target_message
      from public.oct_llama_messages m
      where m.conversation_id = new.id and m.role = 'user';
    event_kind := 'request';
  end if;

  insert into public.oct_chat_push_jobs (subscription_id, conversation_id, message_id, kind)
    select s.id, target_conversation, target_message, event_kind
    from public.oct_chat_push_subscriptions s
    join public.profiles p on p.id = s.admin_id and p.role = 'admin'
    on conflict (subscription_id, conversation_id, message_id) do nothing;
  if found then
    begin
      perform private.oct_chat_push_kick();
    exception when others then
      raise warning 'OCT chat push wake-up failed (%)', sqlstate;
    end;
  end if;
  return new;
exception when others then
  -- Delivery infrastructure must never prevent a customer message or handoff from being saved.
  raise warning 'OCT chat push enqueue failed (%)', sqlstate;
  return new;
end;
$$;

revoke all on function private.oct_chat_push_kick() from public, anon, authenticated;
revoke all on function private.oct_chat_push_enqueue() from public, anon, authenticated;

create trigger oct_chat_push_handoff
  after update of status on public.oct_llama_conversations
  for each row when (old.status is distinct from new.status and new.status = 'human')
  execute function private.oct_chat_push_enqueue();

create trigger oct_chat_push_message
  after insert on public.oct_llama_messages
  for each row when (new.role = 'user')
  execute function private.oct_chat_push_enqueue();

create function public.oct_chat_push_claim()
returns table (
  id uuid, conversation_id uuid, kind text, subscription_id uuid,
  endpoint text, p256dh text, auth_key text, attempts integer
) language sql security invoker set search_path = '' as $$
  with candidate as (
    select j.id
    from public.oct_chat_push_jobs j
    where j.finished_at is null and j.available_at <= now() and j.attempts < 5
      and j.created_at >= now() - interval '10 minutes'
    order by j.created_at desc, j.id
    limit 24
    for update skip locked
  ), reserved as (
    update public.oct_chat_push_jobs j
    set available_at = now() + interval '60 seconds', attempts = j.attempts + 1
    from candidate
    where j.id = candidate.id
    returning j.*
  )
  select r.id, r.conversation_id, r.kind, r.subscription_id,
    case when p.role = 'admin' and c.status = 'human'
      and (c.agent_accepted_at is null or c.request_count > c.agent_read_count)
      then s.endpoint end as endpoint,
    s.p256dh, s.auth_key, r.attempts
  from reserved r
  join public.oct_chat_push_subscriptions s on s.id = r.subscription_id
  join public.profiles p on p.id = s.admin_id
  join public.oct_llama_conversations c on c.id = r.conversation_id;
$$;

revoke all on function public.oct_chat_push_claim() from public, anon, authenticated;
grant execute on function public.oct_chat_push_claim() to service_role;

select cron.schedule('oct-chat-push-retry', '* * * * *', 'select private.oct_chat_push_kick()');
select cron.schedule(
  'oct-chat-push-expire', '32 6 * * *',
  $$delete from public.oct_chat_push_jobs where created_at < now() - interval '2 days'$$
);

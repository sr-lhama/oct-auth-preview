alter table public.oct_phone_ai_calls
  add column notice_attempted_at timestamptz,
  add column notice_accepted_at timestamptz,
  add column estimate_id uuid references public.estimates(id) on delete set null;

grant update (notice_attempted_at, notice_accepted_at) on public.oct_phone_ai_calls to service_role;

create function private.oct_phone_create_estimate(p_conversation text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  call_record public.oct_phone_ai_calls%rowtype;
  details jsonb;
  request_id uuid;
  draft_id uuid;
  quantity_text text;
  quantity_value integer;
  email_address text;
  due_date date;
  product_name text;
  delivery_type text;
begin
  if not coalesce((select private.is_oct_admin()), false) then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  select * into call_record
    from public.oct_phone_ai_calls
    where conversation_id = p_conversation
    for update;

  if not found or call_record.consent_status <> 'granted' then
    raise exception 'Relatório com consentimento confirmado não encontrado.';
  end if;
  if call_record.estimate_id is not null then
    return call_record.estimate_id;
  end if;

  details := call_record.report;
  email_address := lower(btrim(details->>'customer_email'));
  product_name := coalesce(nullif(btrim(details->>'product_type'), ''), nullif(btrim(details->>'garment_model'), ''));
  quantity_text := coalesce(nullif(btrim(details->>'agreed_quantity'), ''), btrim(details->>'requested_quantity'));

  if coalesce(lower(btrim(details->>'estimate_requested')), '') <> 'yes'
    or coalesce(lower(btrim(details->>'email_confirmed')), '') <> 'yes'
    or coalesce(email_address, '') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or nullif(btrim(details->>'customer_name'), '') is null
    or length(regexp_replace(coalesce(details->>'customer_phone', ''), '[^0-9]', '', 'g')) < 10
    or product_name is null
    or coalesce(quantity_text, '') !~ '^[0-9]{1,6}$' then
    raise exception 'Confira o pedido de estimate, contato confirmado, produto e quantidade no relatório.';
  end if;

  quantity_value := quantity_text::integer;
  if quantity_value < 12 then
    raise exception 'O estimate padrão exige pelo menos 12 peças.';
  end if;

  if details->>'requested_delivery_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    begin
      due_date := (details->>'requested_delivery_date')::date;
    exception when invalid_datetime_format or datetime_field_overflow then
      due_date := null;
    end;
  end if;

  delivery_type := case lower(btrim(details->>'delivery_method'))
    when 'pickup' then 'pickup'
    when 'shipping' then 'shipping'
  end;

  request_id := gen_random_uuid();
  insert into public.quote_requests (
    id, request_number, customer_name, company, email, phone, product,
    color, quantity, delivery, need_by, notes
  ) values (
    request_id, 'OCT-Q-PHONE-' || upper(replace(request_id::text, '-', '')),
    btrim(details->>'customer_name'), nullif(btrim(details->>'company_name'), ''),
    email_address, btrim(details->>'customer_phone'), product_name,
    nullif(btrim(details->>'garment_colors'), ''), quantity_value, delivery_type, due_date,
    concat_ws(E'\n',
      'Origem: Sr. Lhama Phone AI. Revisar arte, grade, prazo, frete e preço antes de enviar.',
      'Modelo: ' || nullif(details->>'garment_model', ''),
      'Grade informada: ' || nullif(details->>'garment_sizes', ''),
      'Estampas: ' || nullif(details->>'printing_locations', ''),
      'Entrega: ' || nullif(details->>'delivery_method', ''),
      'Prazo solicitado: ' || nullif(details->>'requested_delivery_date', ''),
      'Urgência: ' || nullif(details->>'rush_order', ''),
      'Resumo: ' || nullif(details->>'call_summary', '')
    )
  );

  draft_id := public.oct_convert_incoming_quote(request_id);
  update public.oct_phone_ai_calls set estimate_id = draft_id where conversation_id = p_conversation;
  return draft_id;
end;
$$;

revoke all on function private.oct_phone_create_estimate(text) from public, anon, authenticated;
grant execute on function private.oct_phone_create_estimate(text) to authenticated;

create function public.oct_phone_create_estimate(p_conversation text)
returns uuid
language sql security invoker
set search_path = ''
as $$
  select private.oct_phone_create_estimate(p_conversation);
$$;

revoke all on function public.oct_phone_create_estimate(text) from public, anon, authenticated;
grant execute on function public.oct_phone_create_estimate(text) to authenticated;

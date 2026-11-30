select 'table:'||table_name||'|'||md5(query_to_xml(format('select * from public.%I as t order by t::text', table_name), false, false, '')::text) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'
union all select 'constraints|'||md5(string_agg(conrelid::regclass::text||conname||pg_get_constraintdef(oid), ',' order by conrelid::regclass::text, conname)) from pg_constraint where connamespace='public'::regnamespace
union all select 'indexes|'||md5(string_agg(indexdef, ',' order by indexname)) from pg_indexes where schemaname='public'
order by 1;

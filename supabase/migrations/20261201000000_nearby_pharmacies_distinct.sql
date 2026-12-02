-- nearby_pharmacies: una fila por farmacia.
--
-- Antes, sin p_medication_id, el LEFT JOIN con pharmacy_stock devolvía una fila
-- por cada producto en stock y el LIMIT se aplicaba sobre esas filas: una sola
-- farmacia con >= p_limit productos ocupaba todo el resultado. Ahora se elige
-- primero la mejor fila de stock por farmacia (DISTINCT ON) y recién después se
-- ordena por distancia y se limita.
--
-- Misma firma que la versión anterior: CREATE OR REPLACE conserva los permisos.
create or replace function public.nearby_pharmacies(
  p_lat           double precision,
  p_lng           double precision,
  p_radius_m      double precision default 5000,
  p_medication_id uuid default null,
  p_limit         integer default 50
)
returns table (
  pharmacy_id    uuid,
  name           text,
  chain          text,
  address        text,
  latitude       double precision,
  longitude      double precision,
  distance_m     double precision,
  is_available   boolean,
  price          numeric(12, 0),
  quantity       integer,
  last_synced_at timestamptz,
  opening_time   time,
  closing_time   time
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select *
  from (
    select distinct on (p.id)
      p.id as pharmacy_id,
      p.name,
      p.chain,
      p.address,
      st_y(p.location::geometry) as latitude,
      st_x(p.location::geometry) as longitude,
      st_distance(
        p.location,
        st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography
      ) as distance_m,
      s.is_available,
      s.price,
      s.quantity,
      s.last_synced_at,
      p.opening_time,
      p.closing_time
    from public.pharmacies p
    left join public.pharmacy_stock s
      on s.pharmacy_id = p.id
     and (p_medication_id is null or s.medication_id = p_medication_id)
    where p.is_active
      and st_dwithin(
        p.location,
        st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography,
        p_radius_m
      )
      and (
        p_medication_id is null
        or (
          s.is_available
          and s.medication_id is not null
          and s.last_synced_at >= now() - interval '12 hours'
        )
      )
    -- Por farmacia: primero stock disponible, luego el más reciente.
    order by p.id, s.is_available desc nulls last, s.last_synced_at desc nulls last
  ) per_pharmacy
  order by per_pharmacy.distance_m asc
  limit greatest(1, least(p_limit, 200));
$$;

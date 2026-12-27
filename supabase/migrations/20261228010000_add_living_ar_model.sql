-- Optional 3D model assets for Home & Living room previews.
alter table public.brand_products
  add column if not exists ar_model_path text;

-- GLB/USDZ models can be larger than product photos. Keep a bounded upload limit.
update storage.buckets
set file_size_limit = greatest(coalesce(file_size_limit, 0), 52428800)
where id = 'brand-product-images';

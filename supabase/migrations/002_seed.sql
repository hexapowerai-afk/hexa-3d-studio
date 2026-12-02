-- HEXA 3D CAR STUDIO — catalogue seed (no prices: prices are entered by admins only) and worker schedule.
insert into cs_finishes(key,name_ar,name_en,category,params,sort) values
('gloss','لامع','Glossy','glossy','{"metalness":0.1,"roughness":0.18,"clearcoat":1,"clearcoatRoughness":0.03}',1),
('matte','مطفي','Matte','matte','{"metalness":0.05,"roughness":0.85,"clearcoat":0,"clearcoatRoughness":1}',2),
('satin','ساتان','Satin','satin','{"metalness":0.25,"roughness":0.5,"clearcoat":0.3,"clearcoatRoughness":0.4}',3),
('metallic','ميتاليك','Metallic','metallic','{"metalness":0.7,"roughness":0.3,"clearcoat":1,"clearcoatRoughness":0.04}',4),
('chrome','كروم','Chrome','chrome','{"metalness":1,"roughness":0.05,"clearcoat":1,"clearcoatRoughness":0.02}',5),
('carbon','كاربون فايبر','Carbon Fiber','carbon','{"metalness":0.3,"roughness":0.3,"clearcoat":1,"clearcoatRoughness":0.03,"texture":"carbon"}',6),
('shift','متغير اللون','Color Shift','color_shift','{"metalness":0.6,"roughness":0.25,"clearcoat":1,"clearcoatRoughness":0.03,"iridescence":1,"iridescenceIOR":1.8}',7),
('cppf','PPF ملون','Colored PPF','colored_ppf','{"metalness":0.2,"roughness":0.15,"clearcoat":1,"clearcoatRoughness":0.02}',8)
on conflict do nothing;

insert into cs_colors(name_ar,name_en,hex,finish_key,sort) values
('أحمر هيكسا','HEXA Red','#b3121f','gloss',1),('أسود مطفي','Matte Black','#111113','matte',2),('أبيض لؤلؤي','Pearl White','#ecebe6','metallic',3),
('رمادي ناردو','Nardo Grey','#7b7f84','satin',4),('فضي','Silver','#b9bcc0','metallic',5),('أزرق ملكي','Royal Blue','#1c3f94','metallic',6),
('أخضر زيتي','Olive Green','#4a5a3a','satin',7),('رملي','Desert Sand','#c2a77d','satin',8),('كروم أسود','Black Chrome','#2a2b2f','chrome',9),
('بنفسجي متغير','Purple Shift','#5b2a86','shift',10);

insert into cs_ppf_types(key,name_ar,name_en,kind,params,sort) values
('clear','PPF شفاف لامع','Clear Gloss PPF','clear_gloss','{"roughness":0.06,"clearcoat":1,"clearcoatRoughness":0.01}',1),
('matte','PPF مطفي','Matte PPF','matte','{"roughness":0.75,"clearcoat":0.1,"clearcoatRoughness":0.9}',2),
('colored','PPF ملون','Colored PPF','colored','{"roughness":0.15,"clearcoat":1,"clearcoatRoughness":0.02}',3)
on conflict do nothing;

insert into cs_tint_films(name_ar,name_en,hex,reflectivity,sort) values
('سيراميك داكن','Ceramic Charcoal','#0b0d10',0.15,1),('كاربون','Carbon','#121212',0.2,2),('عاكس فضي','Silver Reflective','#2c3036',0.6,3);

insert into cs_services(key,category,name_ar,name_en,pricing_mode,sort) values
('ppf_full','ppf','حماية PPF كاملة','Full PPF','per_vehicle',1),
('ppf_part','ppf','حماية PPF لقطعة','PPF per part','per_part',2),
('tint_window','tint','تظليل نافذة','Window tint','per_window',3),
('tint_full','tint','تظليل كامل','Full tint','per_vehicle',4),
('ceramic','ceramic','نانو سيراميك','Ceramic coating','per_vehicle',5),
('color_full','color_change','تغيير لون كامل','Full color change','per_vehicle',6),
('wrap_part','wrap','تغليف قطعة','Wrap per part','per_part',7)
on conflict do nothing;

insert into cs_settings(key,value,is_public) values
('public','{"whatsapp":"","brand":"HEXA POWER","currency":"SAR"}',true),
('ai','{"provider":"meshy","meshy":{"ai_model":"latest","enable_pbr":true},"tripo":{"base_url":"https://openapi.tripo3d.ai/v3","model":""}}',false),
('erp','{"enabled":false,"api_url":"","webhook_urls":[],"events":["quotation.created","design.created"]}',false),
('cron', jsonb_build_object('secret', encode(gen_random_bytes(24),'hex')), false)
on conflict do nothing;

-- AI worker + ERP webhook retries, every minute
select cron.schedule('cs-ai-worker','* * * * *', $$select net.http_post(
  url:='https://yleyedckqryiptmkmxoe.supabase.co/functions/v1/cs-ai',
  headers:=jsonb_build_object('Content-Type','application/json','x-cron-secret',(select value->>'secret' from public.cs_settings where key='cron')),
  body:='{"action":"tick"}'::jsonb, timeout_milliseconds:=55000)$$);

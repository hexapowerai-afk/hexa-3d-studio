// Arabic (RTL) and English (LTR) strings.
const S = {
  ar: {
    home: 'الرئيسية', studio: 'استوديو 3D', services: 'الخدمات', offers: 'العروض', designs: 'تصاميمي', branches: 'الفروع', contact: 'تواصل',
    ai: 'تحويل الصور إلى 3D', admin: 'الإدارة', login: 'دخول', logout: 'خروج', lang: 'English',
    hero_t: 'صمّم حماية سيارتك قبل ما تدخل الورشة', hero_s: 'استوديو ثلاثي الأبعاد من هيكسا باور: لون، PPF، تظليل لكل شباك، وعرض سعر فوري من أسعارنا المعتمدة.',
    start: 'ابدأ التخصيص', pick_vehicle: 'اختر سيارتك', no_vehicles: 'ما في سيارات منشورة بعد. أضف موديل GLB من لوحة الإدارة.',
    paint: 'اللون', ppf: 'حماية PPF', tint: 'التظليل', camera: 'الكاميرا', extras: 'إضافات', quote: 'عرض السعر',
    finish: 'نوع التشطيب', custom_color: 'لون مخصص', metal: 'معدنية', rough: 'خشونة', clear: 'طبقة لمعان', reflect: 'انعكاس',
    compare: 'قبل / بعد', full_ppf: 'حماية كاملة', partial_ppf: 'قطع محددة', tap_parts: 'اضغط على القطع في المجسّم أو من القائمة',
    all_windows: 'كل الشبابيك', film: 'نوع الفيلم', none: 'بدون', tint_note: 'النسبة محاكاة بصرية وليست قياساً بصرياً معتمداً.',
    front: 'أمام', rear: 'خلف', left: 'يسار', right: 'يمين', top: 'أعلى', interior: 'داخلي', cinematic: 'سينمائي', fullscreen: 'ملء الشاشة', autorotate: 'دوران',
    ceramic: 'نانو سيراميك', save: 'حفظ التصميم', share: 'نسخ الرابط', saved: 'تم الحفظ', copied: 'تم نسخ الرابط',
    estimate: 'السعر التقديري', unpriced: 'بدون سعر معتمد — نؤكده لك', total: 'الإجمالي', discount: 'خصم', code: 'كود الخصم',
    name: 'الاسم', phone: 'الجوال', email: 'البريد (اختياري)', branch: 'الفرع', any_branch: 'أي فرع', notes: 'ملاحظات',
    send_quote: 'أرسل طلب عرض السعر', whatsapp: 'تواصل واتساب', quote_sent: 'وصل طلبك. رقم العرض', loading: 'جارٍ التحميل…',
    model_missing: 'لا يوجد موديل 3D لهذه السيارة بعد.', no_parts: 'هذا الموديل غير مقسّم لقطع بعد، فالتحكم بالقطع غير متاح.',
    upload_title: 'ارفع صور السيارة', upload_hint: 'أمامي، خلفي، جانبين، وزوايا 3/4. JPG / PNG / WEBP حتى 20MB.',
    brand: 'الماركة', model: 'الموديل', year: 'السنة', size: 'الفئة', sedan: 'سيدان', suv: 'SUV', large: 'كبيرة',
    convert: 'ابدأ التحويل', need_login: 'سجّل دخولك أولاً', status: 'الحالة', provider: 'المزوّد', progress: 'التقدّم',
    ai_honest: 'التحويل من الصور يعطي مجسّماً تقريبياً وليس موديل مصنع دقيقاً. كل نتيجة تمر على مراجعة الإدارة قبل النشر.',
    awaiting: 'بانتظار إعداد مفتاح المزوّد', email_l: 'البريد الإلكتروني', password: 'كلمة المرور', signup: 'إنشاء حساب', signin: 'دخول',
    my_designs_empty: 'ما عندك تصاميم محفوظة بعد.', open: 'فتح', delete: 'حذف', edit: 'تعديل', add: 'إضافة', cancel: 'إلغاء',
    approve: 'اعتماد', reject: 'رفض', retry: 'إعادة', refresh: 'تحديث', saved_ok: 'تم الحفظ', error: 'صار خطأ',
    contact_t: 'تواصل مع هيكسا باور', offers_empty: 'ما في عروض منشورة حالياً.', services_t: 'خدماتنا',
  },
  en: {
    home: 'Home', studio: '3D Studio', services: 'Services', offers: 'Offers', designs: 'My Designs', branches: 'Branches', contact: 'Contact',
    ai: 'Image to 3D', admin: 'Admin', login: 'Sign in', logout: 'Sign out', lang: 'العربية',
    hero_t: 'Design your protection before you reach the bay', hero_s: 'HEXA POWER 3D studio: paint, PPF, per-window tint and an instant quote from our approved price list.',
    start: 'Start customizing', pick_vehicle: 'Choose your vehicle', no_vehicles: 'No published vehicles yet. Add a GLB model from the admin panel.',
    paint: 'Paint', ppf: 'PPF', tint: 'Tint', camera: 'Camera', extras: 'Extras', quote: 'Quote',
    finish: 'Finish', custom_color: 'Custom color', metal: 'Metallic', rough: 'Roughness', clear: 'Clearcoat', reflect: 'Reflection',
    compare: 'Before / after', full_ppf: 'Full vehicle', partial_ppf: 'Selected parts', tap_parts: 'Tap parts on the model or in the list',
    all_windows: 'All windows', film: 'Film', none: 'None', tint_note: 'Percentages are a visual simulation, not a certified optical measurement.',
    front: 'Front', rear: 'Rear', left: 'Left', right: 'Right', top: 'Top', interior: 'Interior', cinematic: 'Cinematic', fullscreen: 'Fullscreen', autorotate: 'Rotate',
    ceramic: 'Ceramic coating', save: 'Save design', share: 'Copy link', saved: 'Saved', copied: 'Link copied',
    estimate: 'Estimate', unpriced: 'No approved price yet — we will confirm', total: 'Total', discount: 'Discount', code: 'Discount code',
    name: 'Name', phone: 'Mobile', email: 'Email (optional)', branch: 'Branch', any_branch: 'Any branch', notes: 'Notes',
    send_quote: 'Request quotation', whatsapp: 'WhatsApp us', quote_sent: 'Request received. Quote no.', loading: 'Loading…',
    model_missing: 'This vehicle has no 3D model yet.', no_parts: 'This model is not split into parts yet, so part controls are unavailable.',
    upload_title: 'Upload vehicle photos', upload_hint: 'Front, rear, both sides and 3/4 angles. JPG / PNG / WEBP up to 20MB.',
    brand: 'Brand', model: 'Model', year: 'Year', size: 'Size class', sedan: 'Sedan', suv: 'SUV', large: 'Large',
    convert: 'Start conversion', need_login: 'Please sign in first', status: 'Status', provider: 'Provider', progress: 'Progress',
    ai_honest: 'Photo conversion gives an approximate model, not a manufacturer-grade one. Every result is reviewed by an admin before publishing.',
    awaiting: 'Waiting for provider API key', email_l: 'Email', password: 'Password', signup: 'Create account', signin: 'Sign in',
    my_designs_empty: 'You have no saved designs yet.', open: 'Open', delete: 'Delete', edit: 'Edit', add: 'Add', cancel: 'Cancel',
    approve: 'Approve', reject: 'Reject', retry: 'Retry', refresh: 'Refresh', saved_ok: 'Saved', error: 'Something went wrong',
    contact_t: 'Contact HEXA POWER', offers_empty: 'No offers published right now.', services_t: 'Our services',
  },
};
let lang = 'ar';
try { lang = localStorage.getItem('hx_lang') || 'ar'; } catch { /* storage unavailable */ }
export const getLang = () => lang;
export function setLang(l) {
  lang = l; try { localStorage.setItem('hx_lang', l); } catch { /* ignore */ }
  document.documentElement.lang = l; document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
}
export const t = (k) => S[lang][k] ?? S.en[k] ?? k;
export const nm = (row) => (row ? (lang === 'ar' ? row.name_ar || row.ar : row.name_en || row.en) || row.name_en || row.en || '' : '');
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = (n, cur = 'SAR') => new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-SA', { style: 'currency', currency: cur, maximumFractionDigits: 2 }).format(n || 0);
setLang(lang);

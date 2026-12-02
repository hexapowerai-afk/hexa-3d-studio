// Semantic part catalogue. Admins map each mesh of a model to one of these keys.
// group: body = paintable + PPF-able, glass = tintable, other = left as authored.
export const PARTS = [
  { key: 'front_bumper', group: 'body', ar: 'الصدام الأمامي', en: 'Front bumper' },
  { key: 'hood', group: 'body', ar: 'الكبوت', en: 'Hood' },
  { key: 'front_fender_l', group: 'body', ar: 'الرفرف الأمامي يسار', en: 'Front fender L' },
  { key: 'front_fender_r', group: 'body', ar: 'الرفرف الأمامي يمين', en: 'Front fender R' },
  { key: 'headlight_l', group: 'body', ar: 'الشمعة الأمامية يسار', en: 'Headlight L', paint: false },
  { key: 'headlight_r', group: 'body', ar: 'الشمعة الأمامية يمين', en: 'Headlight R', paint: false },
  { key: 'mirror_l', group: 'body', ar: 'المرآة يسار', en: 'Mirror L' },
  { key: 'mirror_r', group: 'body', ar: 'المرآة يمين', en: 'Mirror R' },
  { key: 'door_fl', group: 'body', ar: 'الباب الأمامي يسار', en: 'Front door L' },
  { key: 'door_fr', group: 'body', ar: 'الباب الأمامي يمين', en: 'Front door R' },
  { key: 'door_rl', group: 'body', ar: 'الباب الخلفي يسار', en: 'Rear door L' },
  { key: 'door_rr', group: 'body', ar: 'الباب الخلفي يمين', en: 'Rear door R' },
  { key: 'door_handles', group: 'body', ar: 'مقابض الأبواب', en: 'Door handles' },
  { key: 'rear_fender_l', group: 'body', ar: 'الرفرف الخلفي يسار', en: 'Rear quarter L' },
  { key: 'rear_fender_r', group: 'body', ar: 'الرفرف الخلفي يمين', en: 'Rear quarter R' },
  { key: 'roof', group: 'body', ar: 'السقف', en: 'Roof' },
  { key: 'trunk', group: 'body', ar: 'الشنطة', en: 'Trunk / tailgate' },
  { key: 'rear_bumper', group: 'body', ar: 'الصدام الخلفي', en: 'Rear bumper' },
  { key: 'rocker_l', group: 'body', ar: 'العتبة يسار', en: 'Rocker panel L' },
  { key: 'rocker_r', group: 'body', ar: 'العتبة يمين', en: 'Rocker panel R' },
  { key: 'pillars', group: 'body', ar: 'القوائم', en: 'Pillars' },
  { key: 'body_other', group: 'body', ar: 'هيكل (أخرى)', en: 'Body (other)' },
  { key: 'glass_windshield', group: 'glass', ar: 'الزجاج الأمامي', en: 'Windshield' },
  { key: 'glass_rear', group: 'glass', ar: 'الزجاج الخلفي', en: 'Rear windshield' },
  { key: 'glass_fl', group: 'glass', ar: 'شباك أمامي يسار', en: 'Front left window' },
  { key: 'glass_fr', group: 'glass', ar: 'شباك أمامي يمين', en: 'Front right window' },
  { key: 'glass_rl', group: 'glass', ar: 'شباك خلفي يسار', en: 'Rear left window' },
  { key: 'glass_rr', group: 'glass', ar: 'شباك خلفي يمين', en: 'Rear right window' },
  { key: 'glass_roof', group: 'glass', ar: 'السقف البانورامي', en: 'Panoramic roof' },
  { key: 'taillights', group: 'other', ar: 'الإضاءة الخلفية', en: 'Taillights' },
  { key: 'tire', group: 'other', ar: 'الإطارات', en: 'Tires' },
  { key: 'rim', group: 'other', ar: 'الجنوط', en: 'Rims' },
  { key: 'caliper', group: 'other', ar: 'الكاليبر', en: 'Calipers' },
  { key: 'trim', group: 'other', ar: 'تريم أسود', en: 'Black trim' },
  { key: 'interior', group: 'other', ar: 'المقصورة', en: 'Interior' },
  { key: 'ignore', group: 'other', ar: 'تجاهل', en: 'Ignore' },
];
export const PART = Object.fromEntries(PARTS.map((p) => [p.key, p]));
export const WINDOWS = PARTS.filter((p) => p.group === 'glass').map((p) => p.key);
export const TINT_LEVELS = [5, 15, 20, 30, 35, 50, 70];
export const VIEWS = ['front', 'rear', 'left', 'right', 'front34', 'rear34', 'interior', 'other'];

// Best-effort guess from mesh/material names so admins start from a sensible mapping.
const RULES = [
  [/wind ?shield|windscreen|front.?glass/i, 'glass_windshield'], [/rear.?(glass|window|screen)|back.?glass/i, 'glass_rear'],
  [/sun ?roof|pano|glass.?roof|roof.?glass/i, 'glass_roof'],
  [/(glass|window).*(f|front).*(l|left)|(f|front).*(l|left).*(glass|window)|glass_fl/i, 'glass_fl'],
  [/(glass|window).*(f|front).*(r|right)|(f|front).*(r|right).*(glass|window)|glass_fr/i, 'glass_fr'],
  [/(glass|window).*(r|rear).*(l|left)|glass_rl/i, 'glass_rl'], [/(glass|window).*(r|rear).*(r|right)|glass_rr/i, 'glass_rr'],
  [/hood|bonnet/i, 'hood'], [/front.?bumper|bumper.?f/i, 'front_bumper'], [/rear.?bumper|bumper.?r/i, 'rear_bumper'],
  [/trunk|boot|tailgate|deck.?lid/i, 'trunk'], [/^roof$|roof(?!.?glass)/i, 'roof'],
  [/mirror.*(l|left)|mirror_l/i, 'mirror_l'], [/mirror.*(r|right)|mirror_r/i, 'mirror_r'],
  [/door.*(f|front).*(l|left)|door_fl/i, 'door_fl'], [/door.*(f|front).*(r|right)|door_fr/i, 'door_fr'],
  [/door.*(r|rear).*(l|left)|door_rl/i, 'door_rl'], [/door.*(r|rear).*(r|right)|door_rr/i, 'door_rr'],
  [/handle/i, 'door_handles'], [/(front.?)?fender.*(l|left)|front_fender_l/i, 'front_fender_l'], [/(front.?)?fender.*(r|right)|front_fender_r/i, 'front_fender_r'],
  [/quarter.*(l|left)|rear_fender_l/i, 'rear_fender_l'], [/quarter.*(r|right)|rear_fender_r/i, 'rear_fender_r'],
  [/head.?light.*(l|left)|headlight_l/i, 'headlight_l'], [/head.?light.*(r|right)|headlight_r/i, 'headlight_r'],
  [/tail.?light|rear.?light/i, 'taillights'], [/tire|tyre/i, 'tire'], [/rim|wheel(?!.?well)/i, 'rim'], [/caliper|brake/i, 'caliper'],
  [/interior|seat|dash|steering/i, 'interior'], [/trim|well|grille|black/i, 'trim'], [/glass|window/i, 'glass_windshield'],
  [/paint|body|carpaint|car.?paint/i, 'body_other'],
];
export function guessPart(name = '', material = '') {
  const clean = name.toLowerCase().replace(/[\s.-]+/g, '_').replace(/_\d+$/, '');
  if (PART[clean]) return clean;
  if (/^(tire|rim|caliper)_/.test(clean)) return clean.split('_')[0];
  if (/^taillight/.test(clean)) return 'taillights';
  if (/rear_?fender.*(_l|left)/.test(clean)) return 'rear_fender_l';
  if (/rear_?fender.*(_r|right)/.test(clean)) return 'rear_fender_r';
  for (const [re, key] of RULES) if (re.test(name)) return key;
  for (const [re, key] of RULES) if (re.test(material)) return key;
  return null;
}

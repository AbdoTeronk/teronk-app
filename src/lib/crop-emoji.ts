// Shared crop/commodity emoji lookup for the Borsa ticker & product cards.
// Matched by substring (Arabic + English) so compound names like "بصل ابيض"
// or "باذنجان بلدي" or "فلفل رومي" always get the right icon.

const CROP_EMOJI_RULES: ReadonlyArray<{ match: readonly string[]; emoji: string }> = [
  // Vegetables
  { match: ['طماطم', 'طماط', 'tomato'], emoji: '🍅' },
  { match: ['بطاطا', 'sweet potato'], emoji: '🍠' },
  { match: ['بطاطس', 'potato'], emoji: '🥔' },
  { match: ['بصل اخضر', 'green onion', 'scallion'], emoji: '🧅' },
  { match: ['بصل', 'onion'], emoji: '🧅' },
  { match: ['كرات', 'leek'], emoji: '🧅' },
  { match: ['كوسة', 'كوسه', 'zucchini', 'courgette'], emoji: '🥒' },
  { match: ['خيار', 'cucumber'], emoji: '🥒' },
  { match: ['فلفل الوان', 'فلفل ألوان'], emoji: '🫑' },
  { match: ['فلفل حامي', 'فلفل حار', 'شطة', 'chili'], emoji: '🌶️' },
  { match: ['فلفل', 'pepper', 'capsicum'], emoji: '🫑' },
  { match: ['باذنجان', 'eggplant', 'aubergine'], emoji: '🍆' },
  { match: ['كرنب', 'ملفوف', 'cabbage'], emoji: '🥬' },
  { match: ['قرنبيط', 'cauliflower'], emoji: '🥦' },
  { match: ['بروكلي', 'broccoli'], emoji: '🥦' },
  { match: ['خس', 'lettuce'], emoji: '🥬' },
  { match: ['سبانخ', 'spinach'], emoji: '🥬' },
  { match: ['سلق', 'chard'], emoji: '🥬' },
  { match: ['كرفس', 'celery'], emoji: '🥬' },
  { match: ['جرجير', 'arugula', 'rocket'], emoji: '🥬' },
  { match: ['جزر', 'carrot'], emoji: '🥕' },
  { match: ['بامية', 'باميه', 'okra'], emoji: '🫛' },
  { match: ['بسلة', 'بسله', 'peas'], emoji: '🫛' },
  { match: ['فاصولياء', 'فاصوليا', 'لوبيا', 'فول', 'عدس', 'حمص', 'ترمس', 'bean', 'lentil'], emoji: '🫘' },
  { match: ['ملوخية', 'ملوخيه', 'mallow', 'jute'], emoji: '🍃' },
  { match: ['شبت', 'بقدونس', 'كسبرة', 'كزبرة', 'فينوكيا', 'شمر', 'dill', 'parsley', 'coriander'], emoji: '🌿' },
  { match: ['نعناع', 'mint'], emoji: '🌱' },
  { match: ['ثوم', 'توم', 'garlic'], emoji: '🧄' },
  { match: ['قلقاس', 'taro'], emoji: '🫚' },
  { match: ['لفت', 'بنجر', 'فجل', 'turnip', 'beet', 'radish'], emoji: '🫚' },
  { match: ['زنجبيل', 'ginger'], emoji: '🫚' },
  { match: ['زيتون', 'olive'], emoji: '🫒' },
  // Fruits
  { match: ['ليمون', 'lemon', 'lime'], emoji: '🍋' },
  { match: ['موز', 'banana'], emoji: '🍌' },
  { match: ['تفاح', 'apple'], emoji: '🍎' },
  { match: ['رمان', 'pomegranate'], emoji: '🍎' },
  { match: ['برتقال', 'يوسفي', 'يوسفى', 'orange', 'mandarin', 'tangerine'], emoji: '🍊' },
  { match: ['فراولة', 'فراوله', 'strawberry'], emoji: '🍓' },
  { match: ['عنب', 'grape'], emoji: '🍇' },
  { match: ['مانجو', 'مانجا', 'mango'], emoji: '🥭' },
  { match: ['بطيخ', 'watermelon'], emoji: '🍉' },
  { match: ['شمام', 'كانتلوب', 'كنتالوب', 'melon', 'cantaloupe'], emoji: '🍈' },
  { match: ['خوخ', 'مشمش', 'برقوق', 'peach', 'apricot', 'plum'], emoji: '🍑' },
  { match: ['كمثرى', 'كمثري', 'pear'], emoji: '🍐' },
  { match: ['جوافة', 'جوافه', 'guava'], emoji: '🍈' },
  { match: ['تين', 'fig'], emoji: '🫒' },
  { match: ['بلح', 'تمر', 'تمور', 'date'], emoji: '🌴' },
  { match: ['أفوكادو', 'افوكادو', 'avocado'], emoji: '🥑' },
  { match: ['كيوي', 'kiwi'], emoji: '🥝' },
  // Grains & field crops
  { match: ['أرز', 'ارز', 'رز', 'rice'], emoji: '🍚' },
  { match: ['قمح', 'wheat'], emoji: '🌾' },
  { match: ['ذرة', 'ذره', 'corn', 'maize'], emoji: '🌽' },
  { match: ['قصب', 'sugarcane'], emoji: '🎋' },
  { match: ['سمسم', 'sesame'], emoji: '🌱' },
  { match: ['قطن', 'cotton'], emoji: '☁️' },
  // Other agricultural goods
  { match: ['عسل', 'honey'], emoji: '🍯' },
  { match: ['سمك', 'بلطي', 'بوري', 'أسماك', 'fish'], emoji: '🐟' },
  { match: ['دواجن', 'فراخ', 'دجاج', 'poultry', 'chicken'], emoji: '🐔' },
  { match: ['بيض', 'egg'], emoji: '🥚' },
  { match: ['لبن', 'حليب', 'جبن', 'ألبان', 'البان', 'milk', 'dairy', 'cheese'], emoji: '🥛' },
];

export function getCropEmoji(crop: string): string {
  const raw = (crop || '').trim();
  if (!raw) return '🌿';
  const lower = raw.toLowerCase();
  const matched = CROP_EMOJI_RULES.find((rule) =>
    rule.match.some((k) => raw.includes(k) || lower.includes(k.toLowerCase())),
  );
  return matched ? matched.emoji : '🌿';
}

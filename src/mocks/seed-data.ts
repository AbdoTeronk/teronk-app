import type { Product, TransportProvider, ServiceProvider, Review } from '../types';

export const mockReviews: Review[] = [
  {
    id: 'rev-1',
    userName: 'محمد علي',
    userInitials: 'م.ع',
    rating: 5,
    comment: 'جودة ممتازة وسرعة في التوصيل. الطماطم طازجة جداً والتعامل راقي جداً.',
    commentEn: 'Excellent quality and fast delivery. Tomatoes are very fresh and the seller is extremely professional.',
    date: 'منذ ٣ أيام',
    dateEn: '3 days ago'
  },
  {
    id: 'rev-2',
    userName: 'سارة باسم',
    userInitials: 'س.ب',
    rating: 4,
    comment: 'منتج جيد جداً، سأطلب مرة أخرى بالتأكيد.',
    commentEn: 'Very good product, will definitely order again.',
    date: 'منذ أسبوع',
    dateEn: '1 week ago'
  },
  {
    id: 'rev-3',
    userName: 'أحمد محمود',
    userInitials: 'أ.م',
    rating: 5,
    comment: 'أفضل جودة للبرتقال الصيفي جربتها هذا الموسم، تعبئة ممتازة.',
    commentEn: 'Best quality of Valencia oranges I tried this season, excellent packaging.',
    date: 'منذ يومين',
    dateEn: '2 days ago'
  }
];

export const initialProducts: Product[] = [
  {
    id: 'prod-1',
    ownerId: 'demo-seed',
    title: 'برتقال صيفي فرز أول',
    titleEn: 'Valencia Summer Oranges (Grade A)',
    category: 'fruits',
    price: 4.50,
    unit: 'ج.م / كجم',
    unitEn: 'EGP / kg',
    location: 'مزرعة النيل - المنوفية',
    locationEn: 'Nile Farm - Menofia',
    rating: 4.9,
    reviewsCount: 128,
    farmerName: 'م. أحمد الصاوي',
    farmerRating: 4.8,
    farmerReviewsCount: 124,
    quantityAvailable: 1500,
    quantityUnit: 'كجم',
    quantityUnitEn: 'kg',
    harvestDate: 'أمس',
    harvestDateEn: 'Yesterday',
    description: 'برتقال صيفي فرز أول من مزارعنا بالمنوفية، يتميز بحلاوة طعمه ونسبة عصارة عالية. مناسب للتصدير والبيع المحلي العصائر والفرش.',
    descriptionEn: 'Grade A Valencia oranges from our farms in Menofia, characterized by their sweet taste and high juice yield. Suitable for export and local premium markets.',
    images: [
      'https://lh3.googleusercontent.com/aida-public/AB6AXuAcLqz9V8cFSh0YPOCEDZbg9GP8cbZ9OIjrzEJkd6aoZXNIhTb5gaKtCglDIlJcPu5Z5gHoWncbp35youDJwhr-5aJqyt2UapxDggjrjz0OBiSXjYoK1f93h4uxk_5y3J2sMhYqEMh2R-4cjYZHyrWY8MpzpFaxRX6VBnM8tfUh6Zi4RzBj4d0xAcpTPoA0uV8pDuN2ceol8_UJAYis7tSQRzmLvsLqmPntVB5GO6DohE7RciT0NIrr5aZIM1fB2docdMToi19f8Ow'
    ],
    countryCode: 'EG',
    currency: 'EGP',
    isFeatured: true
  },
  {
    id: 'prod-2',
    ownerId: 'demo-seed',
    title: 'قمح بلدي درجة أولى',
    titleEn: 'Prime Local Wheat (Grade 1)',
    category: 'grains',
    price: 12.00,
    unit: 'ج.م / كجم',
    unitEn: 'EGP / kg',
    location: 'موردين الدلتا - الدقهلية',
    locationEn: 'Delta Suppliers - Daqahlia',
    rating: 4.7,
    reviewsCount: 94,
    farmerName: 'الحاج مصطفى رضوان',
    farmerRating: 4.6,
    farmerReviewsCount: 82,
    quantityAvailable: 5000,
    quantityUnit: 'كجم',
    quantityUnitEn: 'kg',
    harvestDate: 'قبل يومين',
    harvestDateEn: '2 days ago',
    description: 'قمح بلدي درجة أولى نقاوة عالية، مجفف طبيعياً تحت أشعة الشمس ونظيف تماماً من الشوائب والأتربة.',
    descriptionEn: 'Grade 1 local wheat with high purity, naturally sun-dried and completely free of impurities or dust.',
    images: [
      'https://lh3.googleusercontent.com/aida-public/AB6AXuD3v31GDSa10noCPTOOomXhg0USp65ST5w4afwyREaWxWpa6-mY3GBAsbytJBEJexTCTgwoDr7ELKHZ-fItKgzCJkj0NdetND9IAdjdg5kinNkkQWMHmccKw0XJ0IIteFGYpgX9EAlOHi9-gsZT7Lo69T5WacnwPIvcT9sGEcTFwU6iopOhKvurOoOerddB7ZxsOtFkfS0ztYgE82hu8aDmz8SH6jGMrciJIUv0A20R6M7C2ALKmGKSwn5aXpk1k6NJXD0jmDjD300'
    ],
    countryCode: 'EG',
    currency: 'EGP',
    isFeatured: true,
    isSold: true
  },
  {
    id: 'prod-3',
    ownerId: 'demo-seed',
    title: 'خضروات مشكلة طازجة - قطاف اليوم',
    titleEn: 'Fresh Mixed Vegetables - Daily Harvest',
    category: 'vegetables',
    price: 150,
    unit: 'ج.م / قفص',
    unitEn: 'EGP / Crate',
    location: 'المنوفية',
    locationEn: 'Menofia',
    rating: 4.9,
    reviewsCount: 76,
    farmerName: 'م. أحمد الصاوي',
    farmerRating: 4.8,
    farmerReviewsCount: 124,
    quantityAvailable: 30,
    quantityUnit: 'قفص',
    quantityUnitEn: 'Crates',
    harvestDate: 'اليوم صباحاً',
    harvestDateEn: 'Today morning',
    description: 'تشكيلة خضروات طازجة ومختارة بعناية (خيار، فلفل ألوان، كوسة) قطاف الصباح، معبأة في أقفاص خشبية صحية.',
    descriptionEn: 'Carefully selected fresh mixed vegetables (cucumber, bell pepper, zucchini) harvested this morning and packed in clean wooden crates.',
    images: [
      'https://lh3.googleusercontent.com/aida-public/AB6AXuCwxa2X8DaOHIdQYAh2ZROlnq9WN8fgU1IpM6Z6tNbInGpTPu224oESo_2o0lhxS2K2Ut3Bnfg8i9zFvzz_w-t8GqUjGTDgsjcwGxJqLurHs1OhK9S6KwpAT_yEqmBxL4K0i3GCmQWYBSWv_-9YBBqoJqy_wbgdBV-bgpPeQHRiq6IQpMismYAE1OhpoPYy8DgccXP4zyfA7SCyewu9aj6EKij8sx1mmTddoX07445WCOIQUofFX9YD0CIK5T4DfV3ldLoPLGSzU7E'
    ],
    countryCode: 'EG',
    currency: 'EGP'
  },
  {
    id: 'prod-4',
    ownerId: 'demo-seed',
    title: 'بيض مزارع أورجانيك - كرتونة 30 بيضة',
    titleEn: 'Organic Farm Eggs (30 Eggs)',
    category: 'others',
    price: 125,
    unit: 'ج.م / كرتونة',
    unitEn: 'EGP / Crate',
    location: 'الدقهلية',
    locationEn: 'Daqahlia',
    rating: 4.7,
    reviewsCount: 112,
    farmerName: 'الحاج علي مرسي',
    farmerRating: 4.9,
    farmerReviewsCount: 198,
    quantityAvailable: 200,
    quantityUnit: 'كرتونة',
    quantityUnitEn: 'Crates',
    harvestDate: 'أمس',
    harvestDateEn: 'Yesterday',
    description: 'بيض بلدي عضوي مغذى على أعلاف نباتية 100٪ بدون هرمونات أو مضادات حيوية. غني بالبروتين ونكهة مميزة.',
    descriptionEn: 'Organic farm eggs, 100% vegetarian-fed, no hormones or antibiotics. High protein and rich taste.',
    images: [
      'https://lh3.googleusercontent.com/aida-public/AB6AXuBW76p7TlqVXAnw69gZY1LCELACnAqwctlRN3bd9X_0BBccaTG5G5SLXTFuDdd-7AUI5nEolo1A5h4scpXYnhO9pRD7pkHJ0NYyqmjiGpkLeKopOxim3zII7k0DwcKbjJ_5MtbzW9szXDeqQ11B16hOvvZaCZR8X8AJ7uzGFHOM9CPthAzGl4MW4mAcs8MqxIpUydi6ryALPLPlMVpaypobs01je2lqIH16eO6M6IxLQuQoxXGfHJFXd3EjYGxzvC8H3CmBX53FsYI'
    ],
    countryCode: 'EG',
    currency: 'EGP'
  },
  {
    id: 'prod-5',
    ownerId: 'demo-seed',
    title: 'طماطم شيري فاخرة - تعبئة تصدير',
    titleEn: 'Premium Cherry Tomatoes (Export grade)',
    category: 'vegetables',
    price: 45,
    unit: 'ج.م / كجم',
    unitEn: 'EGP / kg',
    location: 'الإسماعيلية',
    locationEn: 'Ismailia',
    rating: 4.8,
    reviewsCount: 65,
    farmerName: 'م. سليمان القاضي',
    farmerRating: 4.7,
    farmerReviewsCount: 54,
    quantityAvailable: 1200,
    quantityUnit: 'كجم',
    quantityUnitEn: 'kg',
    harvestDate: 'أمس',
    harvestDateEn: 'Yesterday',
    description: 'طماطم شيري حمراء زاهية، صلبة ومثالية للتصدير ومحلات السوبرماركت الفاخرة. معبأة في علب مخصصة.',
    descriptionEn: 'Bright red, firm cherry tomatoes, perfect for export and premium retail. Packaged in special clamshells.',
    images: [
      'https://lh3.googleusercontent.com/aida-public/AB6AXuCCwM_1ciz-8o4eF4wxBuOiQpkmIV_BVHGjslTPoY4-QC7563xwRdrUfuCUprfJf0M57ML5luc2mfD34y9YRUKAfVeIuissx9MkGBhfL_EcoTwYDYjTrESCQSt-64ZsAE_Pp__aaw48DfmKNT4ISYBPnMDNNEQvAGk0CHyROx-3HG4YFpLoZVLiG9PZZU4tcAQemFwDk6jKhhnt0ynA5DwuKCTGO1fbRHzKq2BGYaGd8qP6t8eq0uPyU42-105aEZEc7jurVleooCo'
    ],
    countryCode: 'EG',
    currency: 'EGP'
  },
  {
    id: 'prod-6',
    ownerId: 'demo-seed',
    title: 'أسمدة نيتروجينية عالية الجودة 50كجم',
    titleEn: 'Premium Nitrogen Fertilizer 50kg',
    category: 'fertilizers',
    price: 850,
    unit: 'ج.م / شكارة',
    unitEn: 'EGP / Bag',
    location: 'البحيرة',
    locationEn: 'Beheira',
    rating: 4.5,
    reviewsCount: 38,
    farmerName: 'الشركة المصرية للأسمدة',
    farmerRating: 4.5,
    farmerReviewsCount: 38,
    quantityAvailable: 150,
    quantityUnit: 'شكارة',
    quantityUnitEn: 'Bags',
    harvestDate: 'قبل أسبوع',
    harvestDateEn: '1 week ago',
    description: 'أسمدة نيتروجينية عالية النقاء والذوبان، تساعد على تحفيز النمو الخضري للمحاصيل وزيادة الإنتاجية بشكل آمن ومطابق للمواصفات.',
    descriptionEn: 'High purity, fully water-soluble nitrogen fertilizer. Greatly stimulates vegetative growth and boosts yield safely and effectively.',
    images: [
      'https://lh3.googleusercontent.com/aida-public/AB6AXuB6KPGoR9njw2UREoCPUE5CEYvAMGVTH-njBh7sqvm05XWmwBkGjpSgi3DcRqSM_q4VbagGg8tvgVS1tGktAZ4Ngb51mCdqoY-r3Wn41ViBGkkXmRbnVNnZwGy1CP6OcOgqlPERi39fnvXvyjPwsc65_nvt3YOOVxvVdoIVxVXnL3iVp7UHLgBoIrgGFJg3FmuzslgpbdVyxi6dojL5LYCz6QNAvntUTl3qJ_5JT5iRvbmPkq3bqV3ekPtTUlHt82va2fmzVmgKXtM'
    ],
    countryCode: 'EG',
    currency: 'EGP'
  },
  {
    id: 'prod-7',
    ownerId: 'demo-seed',
    title: 'طماطم بلدي طازجة',
    titleEn: 'Fresh Local Tomatoes',
    category: 'vegetables',
    price: 45.00,
    unit: 'ج.م / كجم',
    unitEn: 'EGP / kg',
    location: 'وادي النطرون، مصر',
    locationEn: 'Wadi El Natrun, Egypt',
    rating: 4.8,
    reviewsCount: 124,
    farmerName: 'م. أحمد الصاوي',
    farmerRating: 4.8,
    farmerReviewsCount: 124,
    quantityAvailable: 500,
    quantityUnit: 'كجم',
    quantityUnitEn: 'kg',
    harvestDate: 'أمس',
    harvestDateEn: 'Yesterday',
    description: 'طماطم عضوية فاخرة تمت زراعتها في مزارعنا بوادي النطرون باستخدام تقنيات ري حديثة ودون استخدام مبيدات كيميائية. تتميز بلونها الأحمر القاني ومذاقها الطبيعي الغني. مثالية للبيع بالتجزئة أو التصنيع الغذائي.',
    descriptionEn: 'Premium organic tomatoes grown in our farms in Wadi El Natrun using modern irrigation techniques and without chemical pesticides. Rich deep red color and exquisite natural flavor. Perfect for retail or processing.',
    images: [
      'https://lh3.googleusercontent.com/aida-public/AB6AXuAMfX0_ixxOXS1DaGZpjJyg5dtDbt2rA6jbVdrOYG2pqHYE-hjNB4agZ6STwnM9yObcoOBdpn7skRJM-5drRjclC5HQjtB-UxJXYi80CFaQaFSiiSbjBglv1mIKKSPc4Eyq-tBrCxOxhfsaJq2ZbVyKlE1dnfmlvzX3s6Q7gBl2U94tPeMJlterdMfY9rvdTN_glyWbwoXtBdAYidsGbCka5RzXeGPtkrZlWDBDJPrm1k1a3P2FWn2Zwxuc8k8KUS6PyYlpZvBPRbY',
      'https://lh3.googleusercontent.com/aida-public/AB6AXuBUW45oq2E_oHNqM7MamU2UqWiNkaFe3H-W6EZOO2_1ldgwGISPFWf75ZozXKQcTX-lOQ1tnrrUz6-1PILZL2tgbSlpcv1Dve4v8Cco7B-fXRSVDf49DXTSrQND6L4q38ZRkKtukH4eXkcIX_fKzJdxy1PeViqF_FE-QfH2XpaU53BNiUjNHMBJufibtGvJBSTNmdf_eWrzjLRWTsEFn3ji47Zx70gY6pqN7hw0xSnRfZU0DOXr3A8s-_e4O5tz2EXGFhz5ioYtopc',
      'https://lh3.googleusercontent.com/aida-public/AB6AXuAu46sIWHN30fo-f5lvitmvccTGWMD4hMF_sGbiBDv-sOsvuI4uS9EdBp9FSYC0xYyeA7FOjx-Wy3MinYy1430dbmIC2WhvwxqmKzUYH-nUL2oB9c8NNxXKjfOpwfMlx1Mob4OM3akNgsy3bKz37LczaQLFdMduZFmM8lyJLWzfMpFw4hvtdzg88SllyCfs80KLFvurVwukhGC7NWWy6b2d8-JietvUEQqPv6vmPZ0B1Z5NLkEo3SAdFEBl-8ka0l38DaGL3cm0RIQ',
      'https://lh3.googleusercontent.com/aida-public/AB6AXuDx5hUtmQu-U21tpOOkSEgqshA7lPCVvHztSbwWbPIkBEOMQFUnRPZyGPROUAYcn9woHvmMthAwvIPixdJEyFsL9RI1M1e660EA6qxXTQOUUy6JNg_YgEYY-OL4dHueGn0rk_IfhjDLrMFAmE4EJA-c_WY737HpmsHKcIGE9ZCARfZ_S0bEthqhVrNlt_a3QQOOVMOn4OLgFxXhNTOQpMZ2FMKhmMvVcaO7k9cqueFMiVD2oh5yGlFcdVg3pb5euo7wup8venBucRg'
    ],
    countryCode: 'EG',
    currency: 'EGP'
  },
  {
    id: 'prod-sa-1',
    ownerId: 'demo-seed',
    title: 'تمور خلاص الأحساء فاخرة',
    titleEn: 'Premium Al-Ahsa Khalas Dates',
    category: 'fruits',
    price: 35.00,
    unit: 'ر.س / كجم',
    unitEn: 'SAR / kg',
    location: 'الأحساء، المملكة العربية السعودية',
    locationEn: 'Al-Ahsa, Saudi Arabia',
    rating: 4.9,
    reviewsCount: 450,
    farmerName: 'مزارع النخيل الذهبية',
    farmerRating: 4.9,
    farmerReviewsCount: 820,
    quantityAvailable: 2000,
    quantityUnit: 'كجم',
    quantityUnitEn: 'kg',
    harvestDate: 'قبل أسبوع',
    harvestDateEn: '1 week ago',
    description: 'أجود أنواع تمور الخلاص من واحة الأحساء. تتميز بلونها الذهبي وقوامها الطري وحلاوتها المعتدلة. معبأة بعناية للحفاظ على الجودة.',
    descriptionEn: 'The finest Khalas dates from Al-Ahsa Oasis. Known for their golden color, soft texture, and moderate sweetness. Carefully packed.',
    images: [
      // V22 Phase 5: replaced the third-party Unsplash URL with a
      // self-contained SVG data URI placeholder. Unsplash was never in
      // the production CSP `img-src` allowlist, would fail silently in
      // production, and could rot if Unsplash removed the photo. The
      // data URI is offline-friendly and DEV-only (USE_MOCK_FALLBACK).
      'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="%23d97706"/><text x="50%" y="50%" font-size="0.4" fill="white" text-anchor="middle" dominant-baseline="middle">Dates</text></svg>'
    ],
    countryCode: 'SA',
    currency: 'SAR',
    isFeatured: true
  },
  {
    id: 'prod-us-1',
    ownerId: 'demo-seed',
    title: 'معدة ري ذكية متطورة',
    titleEn: 'Smart Precision Irrigation System',
    category: 'equipment',
    price: 1250,
    unit: '$ / وحدة',
    unitEn: '$ / Unit',
    location: 'كاليفورنيا، الولايات المتحدة',
    locationEn: 'California, USA',
    rating: 4.8,
    reviewsCount: 85,
    farmerName: 'AgTech Solutions US',
    farmerRating: 4.7,
    farmerReviewsCount: 156,
    quantityAvailable: 15,
    quantityUnit: 'وحدة',
    quantityUnitEn: 'Units',
    harvestDate: 'جديد',
    harvestDateEn: 'Brand New',
    description: 'نظام ري ذكي يعتمد على مستشعرات الرطوبة والذكاء الاصطناعي لتقليل استهلاك المياه بنسبة 40٪. متوافق مع كافة المحاصيل.',
    descriptionEn: 'AI-driven smart irrigation system with soil moisture sensors to reduce water usage by 40%. Compatible with all crop types.',
    images: [
      // V22 Phase 5: replaced the third-party Unsplash URL with a
      // self-contained SVG data URI placeholder (same rationale as the
      // SA product above).
      'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="%23065f46"/><text x="50%" y="50%" font-size="0.4" fill="white" text-anchor="middle" dominant-baseline="middle">Irrigation</text></svg>'
    ],
    countryCode: 'US',
    currency: 'USD',
    isFeatured: true
  }
];

export const mockTransportProviders: TransportProvider[] = [
  {
    id: 'trans-1',
    companyName: 'الشركة العربية للنقل اللوجستي',
    companyNameEn: 'Arab Transit Solutions',
    rating: 4.9,
    reviewsCount: 128,
    type: 'dabbaba',
    capacity: '٢٥ طن',
    capacityEn: '25 Tons',
    coverage: 'الدقهلية، المنوفية، البحيرة وكل محافظات الدلتا',
    coverageEn: 'Daqahlia, Menofia, Beheira & Delta Region',
    pricing: '٤٥ ج.م / كم',
    pricingEn: '45 EGP / km',
    isTopRated: true,
    // V22 Phase 5: clearly-fake Egyptian test number (Vodafone range
    // 010 is reserved for testing — no real subscriber can claim all
    // zeros). Avoids accidentally seeding a real citizen's number in
    // DEV-only mock data.
    phone: '+201000000000',
    countryCode: 'EG'
  },
  {
    id: 'trans-2',
    companyName: 'النيل للتبريد السريع',
    companyNameEn: 'Nile Fast Cooling',
    rating: 4.8,
    reviewsCount: 94,
    type: 'barrad',
    capacity: '١٢ طن',
    capacityEn: '12 Tons',
    coverage: 'القاهرة الكبرى، الإسكندرية، وموانئ التصدير',
    coverageEn: 'Greater Cairo, Alexandria & Export Ports',
    pricing: '٦٠ ج.م / كم',
    pricingEn: '60 EGP / km',
    isEco: true,
    // V22 Phase 5: clearly-fake Egyptian test number.
    phone: '+201000000001',
    countryCode: 'EG'
  },
  {
    id: 'trans-3',
    companyName: 'خدمات المزارع المتكاملة',
    companyNameEn: 'Harvest Haulers Ltd',
    rating: 4.7,
    reviewsCount: 215,
    type: 'dabbaba',
    capacity: '٥ طن',
    capacityEn: '5 Tons',
    coverage: 'نقل داخلي من الحقل إلى ثلاجات ومراكز التعبئة',
    coverageEn: 'Internal Field-to-Warehouse Transport',
    pricing: 'حسب المشوار والمسافة',
    pricingEn: 'Flexible / By Trip',
    // V22 Phase 5: clearly-fake Egyptian test number.
    phone: '+201000000002',
    countryCode: 'EG'
  },
  {
    id: 'trans-4',
    companyName: 'CityFresh Express',
    companyNameEn: 'CityFresh Express',
    rating: 4.8,
    reviewsCount: 215,
    type: 'shafr',
    capacity: '١.٥ طن',
    capacityEn: '1.5 Tons',
    coverage: 'القاهرة الكبرى وضواحيها',
    coverageEn: 'Greater Cairo & Environs',
    pricing: '١٥٠ ج.م سعر موحد',
    pricingEn: '150 EGP Flat Rate',
    isEco: true,
    // V22 Phase 5: clearly-fake Egyptian test number.
    phone: '+201000000003',
    countryCode: 'EG'
  },
  {
    id: 'trans-sa-1',
    companyName: 'النقل السريع السعودية',
    companyNameEn: 'Saudi Rapid Transport',
    rating: 4.8,
    reviewsCount: 56,
    type: 'barrad',
    capacity: '٣٠ طن',
    capacityEn: '30 Tons',
    coverage: 'الرياض، جدة، الدمام وكافة مناطق المملكة',
    coverageEn: 'Riyadh, Jeddah, Dammam & All KSA Regions',
    pricing: '٦ ر.س / كم',
    pricingEn: '6 SAR / km',
    countryCode: 'SA',
    // V22 Phase 5: clearly-fake Saudi test number.
    phone: '+966500000000'
  },
  {
    id: 'trans-us-1',
    companyName: 'US Agro Logistics',
    companyNameEn: 'US Agro Logistics',
    rating: 4.7,
    reviewsCount: 42,
    type: 'barrad',
    capacity: '40 Tons',
    capacityEn: '40 Tons',
    coverage: 'California, Arizona, Nevada',
    coverageEn: 'California, Arizona, Nevada',
    pricing: '$2.5 / mile',
    pricingEn: '$2.5 / mile',
    countryCode: 'US',
    phone: '+1 415 555 0123'
  }
];

export const mockServiceProviders: ServiceProvider[] = [
  {
    id: 'serv-1',
    name: 'مجموعة أغري-إكسبورت',
    nameEn: 'Agri-Export Group',
    rating: 4.8,
    sector: 'export',
    description: 'الرائدة في خدمات التصدير والتغليف لأسواق أوروبا والخليج. نضمن أعلى معايير الجودة العالمية وتسهيل المعاملات الجمركية.',
    descriptionEn: 'The leading provider of agricultural export and sorting services targeting European and Gulf markets. Highest compliance standards.',
    location: 'طريق الإسكندرية الصحراوي، مصر',
    locationEn: 'Alexandria Desert Road, Egypt',
    isPremium: true,
    imageUrl: 'https://lh3.googleusercontent.com/aida-public/AB6AXuA7gyz9WkDUX8PWr7tlHAnR9ixxbziuB3a4lNuB4Ypde8WZ_mI48gmin-KlFr2HH0B-y5igRO8JYrFjFquhk525oEGaIcImRNPDdNL2grNyV7V0ohktSSH39J_-cjtsBi_fw-1HK62vWj7DsnPFEZjSmJFAGhe5qIGWQ78U6zlT7ebrCHbXxvIsxLrcTK_bNzDWpk8PDMUzGwU3-IEWiHMLXsCrNKZTZN_-3jK889H1EIo84jAwGIqAkCsMOQAh94XsEGyHNiKvwfc',
    // V22 Phase 5: clearly-fake Egyptian landline test number.
    phone: '+202000000000',
    tags: ['تغليف آلي', 'فحص جودة', 'تخليص جمركي'],
    tagsEn: ['Auto Pack', 'Quality Inspect', 'Customs Clearance'],
    countryCode: 'EG',
    specs: [
      { label: 'سعة المحطة اليومية', labelEn: 'Daily Capacity', value: '١٠٠ طن / يوم', valueEn: '100 Tons / Day' },
      { label: 'الشهادات المعتمدة', labelEn: 'Certificates', value: 'ISO 9001, Global GAP', valueEn: 'ISO 9001, Global GAP' }
    ]
  },
  {
    id: 'serv-2',
    name: 'ثلاجات الوادي المتطورة',
    nameEn: 'Al Wadi Advanced Cold Storage',
    rating: 4.7,
    sector: 'cold_storage',
    description: 'طاقة استيعابية تصل إلى 5000 طن بنظام تحكم ذكي ومتطور للرطوبة والحرارة للحفاظ على جودة ونضارة المحاصيل الحساسة كالفواكه والدرنات.',
    descriptionEn: 'Advanced cold storage facility with 5,000 tons capacity, precise humidity & temperature controls for preserving sensitive harvests.',
    location: 'مدينة السادات، المنوفية',
    locationEn: 'Sadat City, Menofia',
    imageUrl: 'https://lh3.googleusercontent.com/aida-public/AB6AXuByBxvLnPR53YwzxiPQI45pm-hYWnyc76B-7mVKnp2LiH5bSFpfokXv9ESVs_F5Qe7TX630MRcEz3D0TRlt7A_FDMW3DDUTSGPrk9pzyKXBU2Gq7pank_cHIwmnCOW-Pt4uq1oMdPbdVvktGMiPN9kneTNXdcstenXxt5DoP9blRkdo6IGcMrG6XosQnwKWakZO8vqkOegtW6tGNHGK1yfK_J6KJyoWFz-5JwaNF3FwByFsmQPPMdhM5hTHCpshqb-C7QXsBGZ7kN0',
    // V22 Phase 5: clearly-fake Egyptian landline test number.
    phone: '+202000000001',
    tags: ['تبريد سريع', 'رطوبة ذكية', 'أطنان كبيرة'],
    tagsEn: ['Flash Cooling', 'Smart Humidity', 'High Capacity'],
    countryCode: 'EG',
    specs: [
      { label: 'المساحة المتاحة حالياً', labelEn: 'Available Storage', value: '١٢٠٠ طن', valueEn: '1,200 Tons' },
      { label: 'أنظمة التشغيل', labelEn: 'Operation Systems', value: 'هيدروكولينج وتبريد سريع', valueEn: 'Hydrocooling & Quick Cool' }
    ]
  },
  {
    id: 'serv-3',
    name: 'تكنو-فارم لمستلزمات التغليف',
    nameEn: 'Techno-Farm Packaging Systems',
    rating: 4.5,
    sector: 'packaging',
    description: 'صناديق كرتونية وبلاستيكية مطابقة للمواصفات التصديرية والمحلية لحماية الثمار من الكدمات والتعفن أثناء الشحن الطويل.',
    descriptionEn: 'Corrugated cartons and plastic crates compliant with export specifications to shield fruits from damage during long haul.',
    location: 'المنطقة الصناعية، السادس من أكتوبر',
    locationEn: 'Industrial Area, 6th of October City',
    imageUrl: 'https://lh3.googleusercontent.com/aida-public/AB6AXuBCFZFHayUX0HrSrFtsG4CL3KiIxXn2AwtYvCqUmylnvWGuPzB7KxXnrN1Wu2P4LHFWVMkIexGfK_h_8TMEjXbJq_5d3f_lSmhoB15wciCRgry3XGN9hSpXmpY4vVFgfpk5EDDHpz_wIFR9RgovL2mCYk_kkMiPiNplz3t7pemRehyw6Lcvf7vqaAYET0fkAAP8fKPOl8igHQOBabMLFobp6JQVJ-fsBNkQm-NdO1sNHrxw23uMV4Mf3t6dCATG_1yPeX_qJEDz-2k',
    // V22 Phase 5: clearly-fake Egyptian landline test number.
    phone: '+202000000002',
    tags: ['كرتون مقوى', 'بلاستيك صحي', 'توريد فوري'],
    tagsEn: ['Corrugated Cardboard', 'Food-safe Plastic', 'Instant Supply'],
    countryCode: 'EG',
    specs: [
      { label: 'المواد المستخدمة', labelEn: 'Materials Used', value: 'بولي إيثيلين معالج وورق معاد تدويره', valueEn: 'Treated Polyethylene & Recycled Paper' }
    ]
  },
  {
    id: 'serv-4',
    name: 'بيت الخبرة الزراعي والاستشارات',
    nameEn: 'Agricultural Consultancy Hub',
    rating: 4.9,
    sector: 'factory',
    description: 'دعم فني واستشارات زراعية للمزارعين لتحسين جودة التربة، مكافحة الآفات بالطرق البيولوجية، وتهيئة المحاصيل لشهادات التصدير.',
    descriptionEn: 'Technical support and agronomic consultation for soil health optimization, biological pest control, and export standard alignment.',
    location: 'الدقي، الجيزة',
    locationEn: 'Dokki, Giza',
    imageUrl: 'https://lh3.googleusercontent.com/aida-public/AB6AXuCnPa82uc-BpnKvk_6nuRKHOMWhmmMq_ISnG1CsiMYAjvAVLDJ6pzSPc6WRF68hKiIHlwL-7F_6lHvbT7RWVEkrWqTFM0zLC7zS-QaVBWDvS70qvby9OcC6Px2KsYgCqqWyxqdDOZkHhog87d-oqRglCLe_quPVO46gp_qzsIFPgdfkbiTvyuSjSWSedh9NARVeI-qm8uICxcJ8B5-icBdTuCOw7_FGa-Mou6xcBnEZFzN09FHSoGdEEx_MRmlykZ74hi-TXChAye4',
    // V22 Phase 5: clearly-fake Egyptian landline test number.
    phone: '+202000000003',
    tags: ['تحليل تربة', 'مكافحة حيوية', 'تدريب مزارعين'],
    tagsEn: ['Soil Analysis', 'Bio-Control', 'Farmer Training'],
    countryCode: 'EG'
  },
  {
    id: 'serv-sa-1',
    name: 'الخدمات الزراعية الخليجية',
    nameEn: 'Gulf Agricultural Services',
    rating: 4.9,
    sector: 'export',
    description: 'متخصصون في تصدير التمور والمنتجات الزراعية السعودية للأسواق العالمية بأعلى معايير الجودة.',
    descriptionEn: 'Specializing in exporting Saudi dates and agricultural products to global markets with the highest quality standards.',
    location: 'الرياض، المملكة العربية السعودية',
    locationEn: 'Riyadh, Saudi Arabia',
    // V22 Phase 5: replaced the third-party Unsplash URL with a
    // self-contained SVG data URI placeholder (Unsplash not in CSP).
    imageUrl: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="%231e5631"/><text x="50%" y="50%" font-size="0.4" fill="white" text-anchor="middle" dominant-baseline="middle">Gulf Export</text></svg>',
    // V22 Phase 5: clearly-fake Saudi landline test number.
    phone: '+966110000000',
    tags: ['تصدير تمور', 'فحص جودة', 'تغليف'],
    tagsEn: ['Date Export', 'Quality Check', 'Packaging'],
    countryCode: 'SA'
  },
  {
    id: 'serv-us-1',
    name: 'Precision Ag Tech',
    nameEn: 'Precision Ag Tech',
    rating: 4.8,
    sector: 'factory',
    description: 'Providing advanced soil analysis and precision farming technologies for North American farmers.',
    descriptionEn: 'Providing advanced soil analysis and precision farming technologies for North American farmers.',
    location: 'Davis, California, USA',
    locationEn: 'Davis, California, USA',
    // V22 Phase 5: replaced the third-party Unsplash URL with a
    // self-contained SVG data URI placeholder (Unsplash not in CSP).
    imageUrl: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="%23065f46"/><text x="50%" y="50%" font-size="0.4" fill="white" text-anchor="middle" dominant-baseline="middle">Precision Ag</text></svg>',
    // Already uses the Hollywood '555' fake-number convention.
    phone: '+1 530 555 0199',
    tags: ['Soil Analysis', 'Precision Farming', 'Consultancy'],
    tagsEn: ['Soil Analysis', 'Precision Farming', 'Consultancy'],
    countryCode: 'US'
  }
];

export interface AdPackage {
  id: 'basic' | 'premium' | 'golden' | 'vip';
  titleAr: string;
  titleEn: string;
  price: number;
  periodAr: string;
  periodEn: string;
  badge: string;
  icon: string;
  color: string;
  featuresAr: string[];
  featuresEn: string[];
}

export const AD_PACKAGES: AdPackage[] = [
  {
    id: 'basic',
    titleAr: '🥉 الباقة الأساسية',
    titleEn: '🥉 Basic Package',
    price: 200,
    periodAr: 'يومين',
    periodEn: '2 days',
    badge: '🥉',
    icon: '🥉',
    color: 'from-[var(--color-primary-container)] to-[var(--color-surface)] text-[var(--color-on-surface)] border-[var(--color-primary)]/25 focus:ring-[var(--color-primary)]/30',
    featuresAr: [
      'ظهور المنتج فوق باقي المنتجات'
    ],
    featuresEn: [
      'Product appears above other listings'
    ]
  },
  {
    id: 'premium',
    titleAr: '🥈 الباقة المميزة',
    titleEn: '🥈 Premium Package',
    price: 500,
    periodAr: 'أسبوع',
    periodEn: 'week',
    badge: '🥈',
    icon: '🥈',
    color: 'from-[var(--color-secondary-container)] to-[var(--color-surface)] text-[var(--color-on-surface)] border-[var(--color-secondary)]/30 focus:ring-[var(--color-secondary)]/30',
    featuresAr: [
      'كل مميزات الباقة الأساسية',
      'ظهور أعلى من المنتجات العادية',
      'علامة "منتج مميز" جذابة',
      'وصول أكبر للمشترين والتجار'
    ],
    featuresEn: [
      'All Basic Package features',
      'Higher appearance than normal products',
      'Attractive "Featured Product" badge',
      'Larger reach to buyers'
    ]
  },
  {
    id: 'golden',
    titleAr: '🥇 الباقة الذهبية',
    titleEn: '🥇 Golden Package',
    price: 1500,
    periodAr: 'شهر',
    periodEn: 'month',
    badge: '🥇',
    icon: '🥇',
    color: 'from-[var(--color-gold-light)]/20 to-[var(--color-surface)] text-[var(--color-on-surface)] border-[var(--color-gold-light)]/40 focus:ring-[var(--color-gold-light)]/30',
    featuresAr: [
      'ظهور بارز في الصفحة الرئيسية',
      'تثبيت الإعلان في أول نتائج البحث',
      'إشعارات فورية للمستخدمين المهتمين'
    ],
    featuresEn: [
      'Prominent placement on the Homepage',
      'Pin the advertisement at the top of results',
      'Instant push notifications to interested users'
    ]
  },
  {
    id: 'vip',
    titleAr: '👑 باقة الشركات الكبيرة',
    titleEn: '👑 Enterprise Ads',
    price: 10000,
    periodAr: 'شهر',
    periodEn: 'month',
    badge: '👑',
    icon: '👑',
    color: 'from-[var(--color-primary)]/15 to-[var(--color-gold-light)]/15 text-[var(--color-on-surface)] border-[var(--color-primary)]/30 focus:ring-[var(--color-primary)]/30',
    featuresAr: [
      'بانر ترويجي كبير داخل التطبيق',
      'إعلان ثابت ومميز في الصفحة الرئيسية',
      'رعاية قسم كامل (أسمدة - مبيدات - معدات - شحن)',
      'عروض خاصة للمستخدمين وزيادة المبيعات'
    ],
    featuresEn: [
      'Large promotional banner inside the app',
      'Fixed prominent banner on the Homepage',
      'Sponsorship of an entire section (Fertilizers/Equipment/Shipping)',
      'Special user-targeted deals & maximum reach'
    ]
  }
];

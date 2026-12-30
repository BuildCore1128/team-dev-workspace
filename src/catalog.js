(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory());
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const GENRES = [
    { id: 'korean', label: '韓国料理' },
    { id: 'chinese', label: '中華料理' },
    { id: 'japanese', label: '和食' },
    { id: 'western', label: '洋食' },
  ];

  const ITEMS = [
    {
      id: 'egg', type: 'ingredient', label: '卵',
      aliases: ['卵', 'たまご', 'タマゴ', '玉子', 'ﾀﾏｺﾞ', '生卵', '鶏卵'],
    },
    {
      id: 'rice', type: 'ingredient', label: 'ご飯',
      aliases: ['ご飯', 'ごはん', 'ゴハン', 'ライス', '白ご飯', '白米'],
    },
    {
      id: 'onion', type: 'ingredient', label: '玉ねぎ',
      aliases: ['玉ねぎ', 'たまねぎ', 'タマネギ', '玉葱', 'オニオン'],
    },
    {
      id: 'pork', type: 'ingredient', label: '豚肉',
      aliases: ['豚肉', 'ぶた肉', '豚バラ', '豚こま', '豚バラ肉', '豚こま切れ', '豚こま切れ肉'],
    },
    {
      id: 'chicken', type: 'ingredient', label: '鶏肉',
      aliases: ['鶏肉', 'とり肉', '鳥肉', '鶏もも', 'チキン', '鶏もも肉', '鶏むね', '鶏むね肉', '鶏胸肉'],
    },
    {
      id: 'kimchi', type: 'ingredient', label: 'キムチ',
      aliases: ['キムチ', '白菜キムチ', 'きむち'],
    },
    {
      id: 'green-onion', type: 'ingredient', label: 'ねぎ',
      aliases: ['ねぎ', 'ネギ', '長ねぎ', '青ねぎ', '小ねぎ', '万能ねぎ'],
    },
    {
      id: 'tomato', type: 'ingredient', label: 'トマト',
      aliases: ['トマト', 'とまと', 'ミニトマト'],
    },
    {
      id: 'tofu', type: 'ingredient', label: '豆腐',
      aliases: ['豆腐', 'とうふ', '木綿豆腐', '絹ごし豆腐'],
    },
    {
      id: 'wakame', type: 'ingredient', label: 'わかめ',
      aliases: ['わかめ', 'ワカメ', '乾燥わかめ'],
    },
    {
      id: 'spaghetti', type: 'ingredient', label: 'スパゲッティ',
      aliases: ['スパゲッティ', 'スパゲティ', 'パスタ', 'spaghetti'],
    },
    {
      id: 'sausage', type: 'ingredient', label: 'ソーセージ',
      aliases: ['ソーセージ', 'ウインナー', 'ウィンナー', 'ウインナーソーセージ'],
    },
    {
      id: 'cheese', type: 'ingredient', label: 'チーズ',
      aliases: ['チーズ', 'とろけるチーズ', 'ピザ用チーズ'],
    },
    {
      id: 'salt', type: 'seasoning', label: '塩',
      aliases: ['塩', 'しお', '食塩'],
    },
    {
      id: 'oil', type: 'seasoning', label: '油',
      aliases: ['油', 'サラダ油', '植物油', 'あぶら'],
    },
    {
      id: 'soy-sauce', type: 'seasoning', label: 'しょうゆ',
      aliases: ['しょうゆ', '醤油', 'しょう油', 'ショウユ'],
    },
    {
      id: 'miso', type: 'seasoning', label: 'みそ',
      aliases: ['みそ', '味噌', 'ミソ'],
    },
    {
      id: 'ketchup', type: 'seasoning', label: 'ケチャップ',
      aliases: ['ケチャップ', 'トマトケチャップ'],
    },
    {
      id: 'sugar', type: 'seasoning', label: '砂糖',
      aliases: ['砂糖', 'さとう', '上白糖'],
    },
    {
      id: 'pepper', type: 'seasoning', label: 'こしょう',
      aliases: ['こしょう', '胡椒', 'コショウ', 'ブラックペッパー'],
    },
    {
      id: 'mirin', type: 'seasoning', label: 'みりん',
      aliases: ['みりん', '味醂', 'ミリン'],
    },
    {
      id: 'sesame-oil', type: 'seasoning', label: 'ごま油',
      aliases: ['ごま油', '胡麻油', 'ゴマ油'],
    },
    {
      id: 'chicken-stock', type: 'seasoning', label: '鶏がらスープの素',
      aliases: ['鶏がらスープの素', '鶏ガラスープの素', '鶏がらスープ', '鶏がら'],
    },
    {
      id: 'dashi', type: 'seasoning', label: 'だし',
      aliases: ['だし', '出汁', 'ダシ', 'ほんだし', '和風だし', 'だしの素'],
    },
  ];

  const RECIPES = [
    {
      id: 'kr-pork-kimchi',
      name: '豚キムチ炒め',
      genre: 'korean',
      minutes: 15,
      required: ['kimchi', 'oil', 'pork', 'soy-sauce'],
      ingredients: [
        { id: 'pork', amount: '100g' },
        { id: 'kimchi', amount: '80g' },
        { id: 'oil', amount: '小さじ1' },
        { id: 'soy-sauce', amount: '小さじ1/2' },
        { label: '白ごま', amount: '少々', kind: 'optional' },
      ],
      steps: [
        'キムチは大きければ一口大に切ります。豚肉は厚い部分を5mmほどに切りそろえ、一口大に切ります。',
        'フライパンに油を入れて中火で温め、豚肉を重ならないように広げて両面を焼きます。',
        '豚肉の中心まで火が通るように焼きます。厚い部分の中心が75℃に達してから1分以上加熱します。',
        'キムチを加えて中火で1〜2分炒め、しょうゆを回しかけて混ぜます。',
        '火を止めて器に盛り、白ごまがあれば振ります。',
      ],
    },
    {
      id: 'kr-kimchi-chahan',
      name: 'キムチチャーハン',
      genre: 'korean',
      minutes: 10,
      required: ['egg', 'kimchi', 'rice', 'sesame-oil', 'soy-sauce'],
      ingredients: [
        { id: 'rice', amount: '200g' },
        { id: 'kimchi', amount: '50g' },
        { id: 'egg', amount: '1個' },
        { id: 'sesame-oil', amount: '小さじ1' },
        { id: 'soy-sauce', amount: '小さじ1/2' },
        { label: '白ごま', amount: '少々', kind: 'optional' },
      ],
      steps: [
        'キムチを粗く刻み、卵を器に割って混ぜます。',
        'フライパンにごま油を入れて中火で温め、卵を流し入れて大きく混ぜます。',
        '卵が固まり始めたら、炊いたご飯とキムチを加え、ご飯のかたまりをほぐしながら中火で2〜3分炒めます。',
        '卵に火が通ったらしょうゆを回しかけて混ぜ、器に盛って、白ごまがあれば振ります。',
      ],
    },
    {
      id: 'kr-egg-soup',
      name: '韓国風卵スープ',
      genre: 'korean',
      minutes: 10,
      required: ['chicken-stock', 'egg', 'green-onion', 'salt', 'sesame-oil'],
      ingredients: [
        { id: 'egg', amount: '1個' },
        { id: 'green-onion', amount: '10cm' },
        { id: 'chicken-stock', amount: '小さじ1' },
        { id: 'sesame-oil', amount: '小さじ1/2' },
        { id: 'salt', amount: '少々' },
        { label: '水', amount: '250ml', kind: 'assumed' },
      ],
      steps: [
        'ねぎを5mm幅の輪切りにし、卵を器に割って混ぜます。',
        '鍋に水250mlと鶏がらスープの素、塩を入れ、中火で沸かします。',
        'ねぎを入れ、再び沸いたところに卵を細く流し入れ、固まるまで弱火で1分ほど煮ます。',
        '火を止め、ごま油を加えて軽く混ぜてから器に注ぎます。',
      ],
    },
    {
      id: 'cn-onion-egg-chahan',
      name: '玉ねぎと卵のチャーハン',
      genre: 'chinese',
      minutes: 15,
      required: ['egg', 'oil', 'onion', 'rice', 'salt'],
      ingredients: [
        { id: 'rice', amount: '200g' },
        { id: 'egg', amount: '1個' },
        { id: 'onion', amount: '1/4個' },
        { id: 'salt', amount: '少々' },
        { id: 'oil', amount: '大さじ1' },
      ],
      steps: [
        '玉ねぎを5mm角ほどに刻み、卵を器に割って混ぜます。',
        'フライパンに油を入れて中火で温め、玉ねぎを透き通るまで2〜3分炒めます。',
        '玉ねぎを端に寄せて卵を流し入れ、固まり始めたら炊いたご飯を加え、ほぐしながら中火で2〜3分炒めます。',
        '卵に火が通ったら塩を加え、全体を混ぜて器に盛ります。',
      ],
    },
    {
      id: 'cn-tomato-egg',
      name: 'トマトと卵の炒め物',
      genre: 'chinese',
      minutes: 10,
      required: ['egg', 'oil', 'salt', 'sugar', 'tomato'],
      ingredients: [
        { id: 'tomato', amount: '1個' },
        { id: 'egg', amount: '2個' },
        { id: 'salt', amount: '少々' },
        { id: 'oil', amount: '大さじ1' },
        { id: 'sugar', amount: '小さじ1' },
      ],
      steps: [
        'トマトを洗って水気を拭き、へたを取って一口大に切ります。卵は器に割って混ぜます。',
        'フライパンに油の半量を入れて中火で温め、卵を流し入れます。大きく混ぜて半分ほど固まったら、別の器に取り出します。',
        '残りの油を入れ、トマトを中火で1〜2分炒め、砂糖と塩を加えて混ぜます。',
        '卵を戻して大きく混ぜ、卵が全体に固まったら火を止めて器に盛ります。',
      ],
    },
    {
      id: 'jp-oyakodon',
      name: '親子丼',
      genre: 'japanese',
      minutes: 25,
      required: ['chicken', 'egg', 'mirin', 'onion', 'rice', 'soy-sauce', 'sugar'],
      ingredients: [
        { id: 'chicken', amount: '80g' },
        { id: 'egg', amount: '2個' },
        { id: 'onion', amount: '1/4個' },
        { id: 'rice', amount: '200g' },
        { id: 'soy-sauce', amount: '大さじ1' },
        { id: 'mirin', amount: '大さじ1' },
        { id: 'sugar', amount: '小さじ1' },
        { label: '水', amount: '100ml', kind: 'assumed' },
        { label: '三つ葉', amount: '少々', kind: 'optional' },
      ],
      steps: [
        '玉ねぎを5mm幅に切り、卵を器に割って軽く混ぜます。鶏肉は厚さ1cmほどの一口大に切ります。',
        '小さめのフライパンに水100ml、しょうゆ、みりん、砂糖、玉ねぎを入れ、中火で2〜3分煮ます。',
        '鶏肉を重ならないように加え、弱めの中火で火が通るまで煮ます。厚い部分の中心が75℃に達してから1分以上加熱します。',
        '卵を回し入れ、ふたをして弱火で1〜2分煮ます。卵が全体に固まったら火を止めます。',
        '炊いたご飯を器に盛り、煮た具を汁ごとのせ、三つ葉があれば添えます。',
      ],
    },
    {
      id: 'jp-tamagoyaki',
      name: '卵焼き',
      genre: 'japanese',
      minutes: 10,
      required: ['egg', 'oil', 'salt', 'sugar'],
      ingredients: [
        { id: 'egg', amount: '2個' },
        { id: 'sugar', amount: '小さじ1' },
        { id: 'salt', amount: '少々' },
        { id: 'oil', amount: '少々' },
      ],
      steps: [
        '卵を器に割り、砂糖と塩を入れて、白身のかたまりがなくなるまでよく混ぜます。',
        '小さめのフライパンに油を薄く広げて弱めの中火で温め、混ぜた卵の3分の1を流します。',
        '卵が固まり始めたら奥から手前へ巻き、巻いた卵を奥に寄せます。',
        '残りの卵を2回に分けて巻いた部分の下まで流し、そのつど固まり始めたら奥から手前に巻きます。',
        '弱火で転がしながら中心まで火を通し、取り出して食べやすい大きさに切ります。',
      ],
    },
    {
      id: 'jp-tofu-miso-soup',
      name: '豆腐とわかめのみそ汁',
      genre: 'japanese',
      minutes: 10,
      required: ['dashi', 'miso', 'tofu', 'wakame'],
      ingredients: [
        { id: 'tofu', amount: '1/4丁' },
        { id: 'wakame', amount: '乾燥ひとつまみ' },
        { id: 'miso', amount: '大さじ1' },
        { id: 'dashi', amount: '小さじ1/2' },
        { label: '水', amount: '200ml', kind: 'assumed' },
      ],
      steps: [
        '豆腐を1.5cm角に切ります。乾燥わかめを使う場合は袋の表示に従って水で戻し、水気を切ります。',
        '鍋に水200mlとだしを入れて中火で沸かし、豆腐とわかめを加えて弱火で1〜2分温めます。',
        '火を止め、みそをお玉に取り、鍋の汁で溶いてから鍋に戻して混ぜます。',
      ],
    },
    {
      id: 'west-napolitan',
      name: 'ナポリタン',
      genre: 'western',
      minutes: 20,
      required: ['ketchup', 'oil', 'onion', 'salt', 'sausage', 'spaghetti'],
      ingredients: [
        { id: 'spaghetti', amount: '100g' },
        { id: 'onion', amount: '1/4個' },
        { id: 'sausage', amount: '2本' },
        { id: 'ketchup', amount: '大さじ3' },
        { id: 'oil', amount: '小さじ1' },
        { id: 'salt', amount: '少々' },
        { label: '水', amount: '1L（ゆで湯）', kind: 'assumed' },
        { label: '粉チーズ', amount: '少々', kind: 'optional' },
      ],
      steps: [
        '玉ねぎを5mm幅に切り、ソーセージを1cm幅に切ります。',
        '鍋に水1Lを強火で沸かし、塩とスパゲッティを入れます。沸騰を保つ火加減で袋の表示どおりにゆで、ざるに上げます。',
        'フライパンに油を入れて中火で温め、玉ねぎとソーセージを炒めます。玉ねぎがしんなりし、ソーセージの中心まで火が通るのが目安です。',
        'ケチャップを加えて中火で1分ほど炒め、スパゲッティを加えて全体にからめます。',
        '器に盛り、粉チーズがあれば振ります。',
      ],
    },
    {
      id: 'west-cheese-omelet',
      name: 'チーズオムレツ',
      genre: 'western',
      minutes: 10,
      required: ['cheese', 'egg', 'oil', 'pepper', 'salt'],
      ingredients: [
        { id: 'egg', amount: '2個' },
        { id: 'cheese', amount: '30g' },
        { id: 'salt', amount: '少々' },
        { id: 'pepper', amount: '少々' },
        { id: 'oil', amount: '小さじ1' },
      ],
      steps: [
        '卵を器に割り、塩とこしょうを加えて混ぜます。チーズは大きければ細かくちぎります。',
        'フライパンに油を入れて中火で温め、卵を流し入れて大きく混ぜます。',
        '卵が固まり始めたら弱火にして広げ、中央にチーズをのせて二つに折ります。',
        'ふたをして弱火で1〜2分加熱し、中の卵が固まってチーズが溶けたら器に移します。',
      ],
    },
  ];

  return { GENRES, ITEMS, RECIPES };
}));


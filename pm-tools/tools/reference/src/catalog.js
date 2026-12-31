(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory());
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var GENRES = [
  {
    "id": "korean",
    "label": "韓国料理"
  },
  {
    "id": "chinese",
    "label": "中華料理"
  },
  {
    "id": "japanese",
    "label": "和食"
  },
  {
    "id": "western",
    "label": "洋食"
  }
];

  var ITEMS = [
  {
    "id": "egg",
    "type": "ingredient",
    "label": "卵",
    "aliases": [
      "卵",
      "たまご",
      "タマゴ",
      "玉子",
      "ﾀﾏｺﾞ",
      "生卵",
      "鶏卵"
    ]
  },
  {
    "id": "rice",
    "type": "ingredient",
    "label": "ご飯",
    "aliases": [
      "ご飯",
      "ごはん",
      "ゴハン",
      "ライス",
      "白ご飯",
      "白米"
    ]
  },
  {
    "id": "onion",
    "type": "ingredient",
    "label": "玉ねぎ",
    "aliases": [
      "玉ねぎ",
      "たまねぎ",
      "タマネギ",
      "玉葱",
      "オニオン"
    ]
  },
  {
    "id": "pork",
    "type": "ingredient",
    "label": "豚肉",
    "aliases": [
      "豚肉",
      "ぶた肉",
      "豚バラ",
      "豚こま",
      "豚バラ肉",
      "豚こま切れ",
      "豚こま切れ肉"
    ]
  },
  {
    "id": "chicken",
    "type": "ingredient",
    "label": "鶏肉",
    "aliases": [
      "鶏肉",
      "とり肉",
      "鳥肉",
      "鶏もも",
      "チキン",
      "鶏もも肉",
      "鶏むね",
      "鶏むね肉",
      "鶏胸肉"
    ]
  },
  {
    "id": "kimchi",
    "type": "ingredient",
    "label": "キムチ",
    "aliases": [
      "キムチ",
      "白菜キムチ",
      "きむち"
    ]
  },
  {
    "id": "green-onion",
    "type": "ingredient",
    "label": "ねぎ",
    "aliases": [
      "ねぎ",
      "ネギ",
      "長ねぎ",
      "青ねぎ",
      "小ねぎ",
      "万能ねぎ"
    ]
  },
  {
    "id": "tomato",
    "type": "ingredient",
    "label": "トマト",
    "aliases": [
      "トマト",
      "とまと",
      "ミニトマト"
    ]
  },
  {
    "id": "tofu",
    "type": "ingredient",
    "label": "豆腐",
    "aliases": [
      "豆腐",
      "とうふ",
      "木綿豆腐",
      "絹ごし豆腐"
    ]
  },
  {
    "id": "wakame",
    "type": "ingredient",
    "label": "わかめ",
    "aliases": [
      "わかめ",
      "ワカメ",
      "乾燥わかめ"
    ]
  },
  {
    "id": "spaghetti",
    "type": "ingredient",
    "label": "スパゲッティ",
    "aliases": [
      "スパゲッティ",
      "スパゲティ",
      "パスタ",
      "spaghetti"
    ]
  },
  {
    "id": "sausage",
    "type": "ingredient",
    "label": "ソーセージ",
    "aliases": [
      "ソーセージ",
      "ウインナー",
      "ウィンナー",
      "ウインナーソーセージ"
    ]
  },
  {
    "id": "cheese",
    "type": "ingredient",
    "label": "チーズ",
    "aliases": [
      "チーズ",
      "とろけるチーズ",
      "ピザ用チーズ"
    ]
  },
  {
    "id": "salt",
    "type": "seasoning",
    "label": "塩",
    "aliases": [
      "塩",
      "しお",
      "食塩"
    ]
  },
  {
    "id": "oil",
    "type": "seasoning",
    "label": "油",
    "aliases": [
      "油",
      "サラダ油",
      "植物油",
      "あぶら"
    ]
  },
  {
    "id": "soy-sauce",
    "type": "seasoning",
    "label": "しょうゆ",
    "aliases": [
      "しょうゆ",
      "醤油",
      "しょう油",
      "ショウユ"
    ]
  },
  {
    "id": "miso",
    "type": "seasoning",
    "label": "みそ",
    "aliases": [
      "みそ",
      "味噌",
      "ミソ"
    ]
  },
  {
    "id": "ketchup",
    "type": "seasoning",
    "label": "ケチャップ",
    "aliases": [
      "ケチャップ",
      "トマトケチャップ"
    ]
  },
  {
    "id": "sugar",
    "type": "seasoning",
    "label": "砂糖",
    "aliases": [
      "砂糖",
      "さとう",
      "上白糖"
    ]
  },
  {
    "id": "pepper",
    "type": "seasoning",
    "label": "こしょう",
    "aliases": [
      "こしょう",
      "胡椒",
      "コショウ",
      "ブラックペッパー"
    ]
  },
  {
    "id": "mirin",
    "type": "seasoning",
    "label": "みりん",
    "aliases": [
      "みりん",
      "味醂",
      "ミリン"
    ]
  },
  {
    "id": "sesame-oil",
    "type": "seasoning",
    "label": "ごま油",
    "aliases": [
      "ごま油",
      "胡麻油",
      "ゴマ油"
    ]
  },
  {
    "id": "chicken-stock",
    "type": "seasoning",
    "label": "鶏がらスープの素",
    "aliases": [
      "鶏がらスープの素",
      "鶏ガラスープの素",
      "鶏がらスープ",
      "鶏がら"
    ]
  },
  {
    "id": "dashi",
    "type": "seasoning",
    "label": "だし",
    "aliases": [
      "だし",
      "出汁",
      "ダシ",
      "ほんだし",
      "和風だし",
      "だしの素"
    ]
  }
];

  var RECIPES = [
  {
    "id": "kr-pork-kimchi",
    "name": "豚キムチ炒め",
    "genre": "korean",
    "minutes": 15,
    "required": [
      "kimchi",
      "oil",
      "pork",
      "soy-sauce"
    ],
    "ingredients": [
      {
        "id": "pork",
        "amount": "100g"
      },
      {
        "id": "kimchi",
        "amount": "80g"
      },
      {
        "id": "oil",
        "amount": "小さじ1"
      },
      {
        "id": "soy-sauce",
        "amount": "小さじ1/2"
      },
      {
        "label": "白ごま",
        "amount": "少々",
        "kind": "optional"
      }
    ],
    "steps": [
      "豚肉は食べやすい大きさ（3cm幅）に切ります。",
      "フライパンに油を入れ、中火で熱します。",
      "豚肉を入れて炒め、色が変わって火が通るまで3分ほど炒めます。",
      "キムチを加え、強火で1分ほど炒め合わせます。",
      "しょうゆを回し入れ、全体を混ぜたら火を止めます。",
      "器に盛り、好みで白ごまを振ります。"
    ]
  },
  {
    "id": "kr-kimchi-chahan",
    "name": "キムチチャーハン",
    "genre": "korean",
    "minutes": 10,
    "required": [
      "egg",
      "kimchi",
      "rice",
      "sesame-oil",
      "soy-sauce"
    ],
    "ingredients": [
      {
        "id": "rice",
        "amount": "200g"
      },
      {
        "id": "kimchi",
        "amount": "50g"
      },
      {
        "id": "egg",
        "amount": "1個"
      },
      {
        "id": "sesame-oil",
        "amount": "小さじ1"
      },
      {
        "id": "soy-sauce",
        "amount": "小さじ1/2"
      },
      {
        "label": "白ごま",
        "amount": "少々",
        "kind": "optional"
      }
    ],
    "steps": [
      "キムチは細かく刻みます。",
      "フライパンにごま油を入れ、中火で熱して溶いた卵を流し入れます。",
      "卵が半熟になったら、ご飯を加えて強火で炒めます。",
      "ご飯がほぐれたらキムチを加え、さらに1分ほど炒めます。",
      "しょうゆを鍋肌から回し入れ、全体を混ぜます。",
      "器に盛り、好みで白ごまを振ります。"
    ]
  },
  {
    "id": "kr-egg-soup",
    "name": "韓国風卵スープ",
    "genre": "korean",
    "minutes": 10,
    "required": [
      "chicken-stock",
      "egg",
      "green-onion",
      "salt",
      "sesame-oil"
    ],
    "ingredients": [
      {
        "id": "egg",
        "amount": "1個"
      },
      {
        "id": "green-onion",
        "amount": "10cm"
      },
      {
        "id": "chicken-stock",
        "amount": "小さじ1"
      },
      {
        "id": "sesame-oil",
        "amount": "小さじ1/2"
      },
      {
        "id": "salt",
        "amount": "少々"
      },
      {
        "label": "水",
        "amount": "250ml",
        "kind": "assumed"
      }
    ],
    "steps": [
      "ねぎは小口切りにします。卵は割りほぐします。",
      "小鍋に水250mlと鶏がらスープの素を入れ、中火にかけます。",
      "煮立ったら弱火にして、溶き卵を細く回し入れます。",
      "卵がふわっと固まったらねぎを加え、塩で味を調えます。",
      "ごま油を回しかけて、火を止めます。"
    ]
  },
  {
    "id": "cn-onion-egg-chahan",
    "name": "玉ねぎと卵のチャーハン",
    "genre": "chinese",
    "minutes": 15,
    "required": [
      "egg",
      "oil",
      "onion",
      "rice",
      "salt"
    ],
    "ingredients": [
      {
        "id": "rice",
        "amount": "200g"
      },
      {
        "id": "egg",
        "amount": "1個"
      },
      {
        "id": "onion",
        "amount": "1/4個"
      },
      {
        "id": "salt",
        "amount": "少々"
      },
      {
        "id": "oil",
        "amount": "大さじ1"
      }
    ],
    "steps": [
      "玉ねぎは5mm角のみじん切りにします。卵は溶きほぐします。",
      "フライパンに油を入れ、強火で熱して卵を流し入れます。",
      "卵が半熟のうちにご飯を加え、お玉の背で押しつけるようにほぐします。",
      "玉ねぎを加え、強火でパラパラになるまで2分ほど炒めます。",
      "塩を振って全体を混ぜ、器に盛ります。"
    ]
  },
  {
    "id": "cn-tomato-egg",
    "name": "トマトと卵の炒め物",
    "genre": "chinese",
    "minutes": 10,
    "required": [
      "egg",
      "oil",
      "salt",
      "sugar",
      "tomato"
    ],
    "ingredients": [
      {
        "id": "tomato",
        "amount": "1個"
      },
      {
        "id": "egg",
        "amount": "2個"
      },
      {
        "id": "salt",
        "amount": "少々"
      },
      {
        "id": "oil",
        "amount": "大さじ1"
      },
      {
        "id": "sugar",
        "amount": "小さじ1"
      }
    ],
    "steps": [
      "トマトはヘタを取り、一口大のくし形に切ります。",
      "卵に塩を少々加えて、よく溶きほぐします。",
      "フライパンに油を入れて強火で熱し、卵を入れて大きく混ぜ、半熟で一度取り出します。",
      "同じフライパンにトマトを入れ、中火で1分ほど炒めます。",
      "砂糖を加えて混ぜ、取り出した卵を戻してさっと合わせます。"
    ]
  },
  {
    "id": "jp-oyakodon",
    "name": "親子丼",
    "genre": "japanese",
    "minutes": 25,
    "required": [
      "chicken",
      "egg",
      "mirin",
      "onion",
      "rice",
      "soy-sauce",
      "sugar"
    ],
    "ingredients": [
      {
        "id": "chicken",
        "amount": "80g"
      },
      {
        "id": "egg",
        "amount": "2個"
      },
      {
        "id": "onion",
        "amount": "1/4個"
      },
      {
        "id": "rice",
        "amount": "200g"
      },
      {
        "id": "soy-sauce",
        "amount": "大さじ1"
      },
      {
        "id": "mirin",
        "amount": "大さじ1"
      },
      {
        "id": "sugar",
        "amount": "小さじ1"
      },
      {
        "label": "水",
        "amount": "100ml",
        "kind": "assumed"
      },
      {
        "label": "三つ葉",
        "amount": "少々",
        "kind": "optional"
      }
    ],
    "steps": [
      "鶏肉は一口大に、玉ねぎは薄切りにします。卵は軽く溶きほぐします。",
      "小さめのフライパンに水100ml、しょうゆ、みりん、砂糖を入れ、中火にかけます。",
      "煮立ったら鶏肉と玉ねぎを入れ、ふたをして5分ほど煮ます。",
      "鶏肉に火が通ったのを確かめ、溶き卵を回し入れて、ふたをして1分蒸らします。",
      "どんぶりにご飯を盛り、手順4をのせます。好みで三つ葉を飾ります。"
    ]
  },
  {
    "id": "jp-tamagoyaki",
    "name": "卵焼き",
    "genre": "japanese",
    "minutes": 10,
    "required": [
      "egg",
      "oil",
      "salt",
      "sugar"
    ],
    "ingredients": [
      {
        "id": "egg",
        "amount": "2個"
      },
      {
        "id": "sugar",
        "amount": "小さじ1"
      },
      {
        "id": "salt",
        "amount": "少々"
      },
      {
        "id": "oil",
        "amount": "少々"
      }
    ],
    "steps": [
      "ボウルに卵を割り入れ、砂糖と塩を加えてよく溶きほぐします。",
      "卵焼き器に油を薄くひき、中火で熱します。",
      "卵液の三分の一を流し入れ、半熟のうちに奥から手前へ巻きます。",
      "空いたところに油を薄くひき、残りの卵液を2回に分けて同じように巻きます。",
      "粗熱がとれたら食べやすい大きさに切ります。"
    ]
  },
  {
    "id": "jp-tofu-miso-soup",
    "name": "豆腐とわかめのみそ汁",
    "genre": "japanese",
    "minutes": 10,
    "required": [
      "dashi",
      "miso",
      "tofu",
      "wakame"
    ],
    "ingredients": [
      {
        "id": "tofu",
        "amount": "1/4丁"
      },
      {
        "id": "wakame",
        "amount": "乾燥ひとつまみ"
      },
      {
        "id": "miso",
        "amount": "大さじ1"
      },
      {
        "id": "dashi",
        "amount": "小さじ1/2"
      },
      {
        "label": "水",
        "amount": "200ml",
        "kind": "assumed"
      }
    ],
    "steps": [
      "豆腐は1.5cm角に切ります。乾燥わかめは水で戻して水気を切ります。",
      "鍋に水200mlとだしを入れ、中火にかけます。",
      "煮立ったら豆腐とわかめを加え、弱火で1分ほど温めます。",
      "火を止め、みそを溶き入れます。",
      "再び温めて、煮立つ前に火を止めます。"
    ]
  },
  {
    "id": "west-napolitan",
    "name": "ナポリタン",
    "genre": "western",
    "minutes": 20,
    "required": [
      "ketchup",
      "oil",
      "onion",
      "salt",
      "sausage",
      "spaghetti"
    ],
    "ingredients": [
      {
        "id": "spaghetti",
        "amount": "100g"
      },
      {
        "id": "onion",
        "amount": "1/4個"
      },
      {
        "id": "sausage",
        "amount": "2本"
      },
      {
        "id": "ketchup",
        "amount": "大さじ3"
      },
      {
        "id": "oil",
        "amount": "小さじ1"
      },
      {
        "id": "salt",
        "amount": "少々"
      },
      {
        "label": "水",
        "amount": "1L（ゆで湯）",
        "kind": "assumed"
      },
      {
        "label": "粉チーズ",
        "amount": "少々",
        "kind": "optional"
      }
    ],
    "steps": [
      "玉ねぎは薄切り、ソーセージは斜め薄切りにします。",
      "大きめの鍋に水1Lを沸かし、塩を入れてスパゲッティを袋の表示時間どおりにゆでます。",
      "フライパンに油を入れ、中火で玉ねぎとソーセージを2分ほど炒めます。",
      "ケチャップを加え、1分ほど炒めて水分を飛ばします。",
      "ゆでたスパゲッティを加え、全体にからめるように炒め合わせます。",
      "器に盛り、好みで粉チーズを振ります。"
    ]
  },
  {
    "id": "west-cheese-omelet",
    "name": "チーズオムレツ",
    "genre": "western",
    "minutes": 10,
    "required": [
      "cheese",
      "egg",
      "oil",
      "pepper",
      "salt"
    ],
    "ingredients": [
      {
        "id": "egg",
        "amount": "2個"
      },
      {
        "id": "cheese",
        "amount": "30g"
      },
      {
        "id": "salt",
        "amount": "少々"
      },
      {
        "id": "pepper",
        "amount": "少々"
      },
      {
        "id": "oil",
        "amount": "小さじ1"
      }
    ],
    "steps": [
      "ボウルに卵を割り入れ、塩とこしょうを加えてよく溶きほぐします。",
      "フライパンに油を入れ、中火で熱します。",
      "卵液を流し入れ、箸で大きく混ぜて半熟にします。",
      "中央にチーズをのせ、卵を半分に折りたたみます。",
      "形を整えて器に盛ります。"
    ]
  }
];

  return { GENRES: GENRES, ITEMS: ITEMS, RECIPES: RECIPES };
}));

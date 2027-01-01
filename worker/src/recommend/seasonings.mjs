export const SEASONINGS = [
  { id: "salt", names: ["塩","salt","소금","盐"], aliases: ["食塩","岩塩","海塩","天然塩","ソルト","sea salt","천일염","食盐","海盐"] },
  { id: "oil", names: ["油","cooking oil","식용유","食用油"], aliases: ["サラダ油","植物油","菜種油","なたね油","キャノーラ油","米油","vegetable oil","oil","canola oil","기름","샐러드유","카놀라유","식물성기름","色拉油"] },
  { id: "soy-sauce", names: ["しょうゆ","soy sauce","간장","酱油"], aliases: ["醤油","醬油","しょう油","濃口醤油","薄口醤油","soy","진간장","국간장","生抽","老抽"] },
  { id: "miso", names: ["みそ","miso","된장","味噌"], aliases: ["ミソ","miso paste","미소","日式味噌"] },
  { id: "ketchup", names: ["ケチャップ","ketchup","케첩","番茄酱"], aliases: ["トマトケチャップ","tomato ketchup","catsup","토마토케첩","番茄沙司"] },
  { id: "sugar", names: ["砂糖","sugar","설탕","白糖"], aliases: ["上白糖","グラニュー糖","白砂糖","三温糖","white sugar"] },
  { id: "pepper", names: ["こしょう","pepper","후추","胡椒"], aliases: ["コショウ","ブラックペッパー","黒こしょう","白こしょう","black pepper","white pepper","黑胡椒","白胡椒"] },
  { id: "mirin", names: ["みりん","mirin","미림","味淋"], aliases: ["味醂","ミリン","本みりん","맛술"] },
  { id: "sesame-oil", names: ["ごま油","sesame oil","참기름","芝麻油"], aliases: ["胡麻油","ゴマ油","香油"] },
  { id: "chicken-stock", names: ["鶏がらスープの素","chicken stock","치킨스톡","鸡粉"], aliases: ["鶏ガラスープの素","鶏がらスープ","鶏ガラスープ","鶏がら","チキンスープの素","チキンブイヨン","chicken broth","chicken bouillon","chicken stock powder","닭육수","닭고기육수","鸡汤","鸡精"] },
  { id: "dashi", names: ["だし","dashi","다시","日式高汤"], aliases: ["出汁","ダシ","和風だし","顆粒だし","だしの素","本だし","鰹だし","かつおだし","dashi stock","다시마육수","高汤"] },
];

export function selectedSeasonings(ids) {
  return SEASONINGS.filter(({ id }) => ids.includes(id));
}

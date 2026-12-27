/** OpenStreetMap tags and map tile classes, by the original category they belong to. */
const KINDS: Record<string, string> = {
  restaurant: "restaurant fast_food food_court ice_cream",
  cafe: "cafe bakery pastry confectionery coffee tea bubble_tea",
  bar: "bar pub biergarten beer nightclub",
  hotel: "lodging hotel hostel guest_house motel apartment chalet camp_site caravan_site alpine_hut wilderness_hut resort",
  museum: "museum gallery art_gallery library arts_centre planetarium",
  sight:
    "attraction viewpoint artwork monument castle memorial ruins archaeological_site tower place_of_worship mosque church cathedral temple synagogue town_hall palace fort city_gate lighthouse bridge fountain windmill watermill aqueduct tomb building townhall historic",
  nature: "park garden nature_reserve national_park protected_area beach peak volcano waterfall cave_entrance forest wood water lake river bay cape island islet cliff glacier hot_spring spring dog_park picnic_site valley natural",
  activity: "theme_park zoo aquarium water_park stadium cinema theatre music sports_centre swimming_pool swimming swimming_area bowling_alley escape_game miniature_golf golf_course ice_rink playground marina casino spa public_bath sauna attraction_ride boxing pitch skiing leisure sport",
  shop: "shop grocery clothing_store alcohol_shop butcher bicycle car hairdresser laundry mall marketplace supermarket convenience department_store",
  city: "city town village hamlet suburb neighbourhood quarter borough district county state province region country municipality locality administrative place city_district",
};
const BY_KIND = new Map(Object.entries(KINDS).flatMap(([id, words]) => words.split(" ").map((w) => [w, id] as const)));

/** The category of an OpenStreetMap tag such as amenity=cafe. */
export function categoryOfTag(key: string, value: string): string {
  // Shops are many, and a few of them are cafés. "coffee" sells beans, but that is close enough.
  const known = BY_KIND.get(value);
  if (key === "shop") return known === "cafe" ? "cafe" : "shop";
  return known ?? BY_KIND.get(key) ?? "other";
}

/** The category of something in a vector map tile. */
export const categoryOfPoi = (kind: string, subclass: string): string => BY_KIND.get(subclass) ?? BY_KIND.get(kind) ?? "other";

/** Things in the tiles that someone might want to save, each with its category. Benches and bus stops aren't. */
export const POI_CLASSES: Record<string, string> = Object.fromEntries(
  "restaurant fast_food ice_cream cafe bakery bar beer lodging museum art_gallery library attraction monument castle place_of_worship town_hall park garden campsite golf stadium cinema theatre music zoo aquarium sports_centre swimming_pool swimming shop grocery clothing_store alcohol_shop butcher bicycle theatre harbor"
    .split(" ")
    .map((c) => [c, BY_KIND.get(c) ?? ({ campsite: "hotel", golf: "activity" } as Record<string, string>)[c] ?? "other"])
);

"""Men's image list: every MEN and UNISEX service on the menu, one image per variant.

Each entry is (slug, service, variant, title, subtitle, about, scene):
  service / variant  exact names from bn/scripts/menu, so images can be matched back to the catalog
  title / subtitle   text drawn on the image by compose.py
  about              the short description of what the image shows
  scene              what the camera sees; prompts.py wraps it with the shared photographic style

`{man}` in a scene is replaced with one of the customer descriptions in prompts.py.
"""

IMAGES: list[dict] = []


def add(slug, service, variant, title, subtitle, about, scene):
    IMAGES.append(dict(slug=slug, service=service, variant=variant, title=title, subtitle=subtitle, about=about, scene=scene))


def tiers(prefix, service, title, subtitle, labels, about, scenes):
    """One image per size/length tier. `about` and `scenes` are per-label lists."""
    for label, text, scene in zip(labels, about, scenes):
        add(f"{prefix}--{label.lower().replace(' ', '-')}", service, label, title, f"{subtitle} · {label}", text, scene)


CAPE = "He wears a plain black salon cape with a white paper neck strip."
CHAIR = "He sits upright in a black salon chair."
BASIN = "He lies back in a reclining backwash chair with his neck resting in a white ceramic salon wash basin, eyes closed and relaxed, a dark towel around his shoulders."
BED = "He lies on his back on a spa facial bed with a white towel headband holding his hair back and a white towel folded across his chest, eyes closed."
GLOVES = "the stylist's hands in black nitrile gloves"
SHORT = "short neatly cut black hair"
MEDIUM = "medium-length black hair that covers his ears and reaches the collar"
LONG = "long straight black hair that falls to his shoulders"

# ---------------------------------------------------------------- HAIRCUTS & HAIR WASH
S = "Classic Hair Cut"
V = "Trim, U-Cut, Straight Cut"
add("classic-hair-cut--trim", S, V, "Trim", "Classic Hair Cut",
    "A tidy scissor trim that takes off uneven ends and keeps the same shape.",
    f"{{man}} with {SHORT}, seen in three-quarter profile. {CHAIR} {CAPE} A barber stands behind him; the barber's hands hold a black comb lifting the hair on top of his head and a pair of steel scissors trimming just the tips above the comb. A few tiny cut hairs lie on the cape.")
add("classic-hair-cut--u-cut", S, V, "U-Cut", "Classic Hair Cut",
    "The back is shaped into a soft rounded U at the neckline.",
    f"Back view of {{man}} with {MEDIUM}, combed straight down and damp. {CHAIR} {CAPE} The stylist's hands hold a comb and scissors at the nape, cutting the ends so the hairline at the back forms a soft rounded U curve. The U shape of the hair against the black cape is clearly visible.")
add("classic-hair-cut--straight-cut", S, V, "Straight Cut", "Classic Hair Cut",
    "The ends are cut to one clean, level line.",
    f"Back view of {{man}} with {MEDIUM}, combed straight down and damp. {CHAIR} {CAPE} The stylist holds a comb flat and horizontal across the back of his neck as a guide and cuts the ends with scissors in one perfectly straight level line.")
add("classic-hair-cut--fringe", S, "Fringe / Bongs", "Fringe Cut", "Classic Hair Cut",
    "A quick reshape of the front fringe only.",
    f"Front view of {{man}} with a straight black fringe falling over his forehead, eyes looking down. {CHAIR} {CAPE} The stylist's fingers hold the damp fringe flat between two fingers just above his eyebrows while scissors cut it straight across.")

S = "Advance Hair Cut"
add("advance-hair-cut--layer-cut", S, None, "Layer Cut", "Advance Hair Cut · Wash Included",
    "Hair cut in graduated lengths for movement and shape.",
    f"{{man}} with {MEDIUM}, seen from the side. {CHAIR} {CAPE} The stylist lifts a section of hair straight up from the top of his head between two fingers and cuts across it with scissors, so the layered, textured lengths around it are visible. Sectioning clips hold the rest of the hair.")
add("advance-hair-cut--creative-cut", S, None, "Creative Cut", "Advance Hair Cut · Wash Included",
    "A personalised, trend-led cut such as a textured crop with a fade.",
    f"{{man}} with a modern textured crop on top and a low skin fade at the sides, seen in profile. {CHAIR} {CAPE} A barber guides a cordless black hair clipper upward along the side of his head near the ear, blending the fade, while the other hand steadies the top of his head.")
add("layer-trim", "Layer Trim", None, "Layer Trim", "Hair Cut",
    "A light refresh that tidies existing layers without changing the length.",
    f"{{man}} with layered {MEDIUM}, seen in three-quarter view. {CHAIR} {CAPE} The stylist holds the ends of one layer between two fingers at the side of his head and snips only the very tips with scissors pointed into the hair. The layered shape stays long.")

tiers("hair-wash", "Hair Wash", "Hair Wash", "Shampoo · Conditioning · Blast Dry", ["Small", "Medium", "Large"],
      ["Shampoo, conditioning and blast dry for short hair.",
       "Shampoo, conditioning and blast dry for medium-length hair.",
       "Shampoo, conditioning and blast dry for long, full hair."],
      [f"{{man}} with {SHORT}. {BASIN} A stylist's bare hands work a white shampoo lather through his wet hair. Side view from the basin.",
       f"{{man}} with {MEDIUM}. {BASIN} A stylist's hands massage a rich white shampoo lather through his wet hair, which spreads into the basin. Side view.",
       f"{{man}} with {LONG}. {BASIN} A stylist rinses his long wet hair, spread out in the basin, with a hand-held shower spray; one hand runs through the lengths. Side view."])
tiers("advanced-hair-wash", "Advanced Hair Wash", "Advanced Hair Wash", "Deep Cleanse · Conditioning · Blast Dry", ["Small", "Medium", "Large"],
      ["A more thorough wash and conditioning for short hair.",
       "A more thorough wash and conditioning for medium-length hair.",
       "A more thorough wash and conditioning for long, full hair."],
      [f"{{man}} with {SHORT}. {BASIN} A stylist's fingertips massage a creamy white conditioner into his scalp in small circles; a folded warm towel rests under his neck. View from above the basin.",
       f"{{man}} with {MEDIUM}. {BASIN} A stylist combs creamy white conditioner through his wet hair with a wide-tooth comb. View from the side of the basin.",
       f"{{man}} with {LONG}, damp after a wash. {CHAIR} A dark towel lies over his shoulders. A stylist dries the long hair with a black hair dryer, lifting the lengths with the other hand. Three-quarter view."])
add("hair-cut-premium", "Hair Cut", None, "Hair Cut", "Premium",
    "A full premium haircut with detailed finishing.",
    f"{{man}} with a sharp short haircut and neat side parting, seen in profile. {CHAIR} {CAPE} A senior barber leans in and refines the hairline around his ear with a small cordless trimmer, a comb held in the other hand.")
add("hair-wash-onwards", "Hair Wash (On Words)", None, "Hair Wash", "Premium · Onwards",
    "A cleansing wash only, priced from a starting rate by hair length.",
    f"{{man}} with {SHORT}. {BASIN} A stylist rinses the shampoo out of his hair with a hand-held shower spray, the water running into the basin. Close side view.")
add("straight-one-length", "Straight One Length (On Words)", None, "Straight One Length", "Hair Cut · Onwards",
    "A blunt cut where all the hair meets at one even length.",
    f"Back view of {{man}} with {LONG}, wet and combed perfectly straight down his back over a black cape. {CHAIR} The stylist's hands hold a comb and scissors and cut the ends in one blunt, level line just above the shoulders.")
add("wash", "Wash", None, "Wash", "Basic Rinse",
    "A plain hair wash with no conditioning or styling.",
    f"{{man}} with {SHORT}. {BASIN} A stylist's hand supports his head while clear water from the basin's shower spray rinses his wet hair. No foam. View from above the basin.")

# ---------------------------------------------------------------- HAIR STYLING
tiers("blow-dry", "Blow Dry", "Blow Dry", "Straight Finish", ["Small", "Medium", "Long"],
      ["A smooth, straight blow dry for short hair.",
       "A smooth, straight blow dry for medium-length hair.",
       "A smooth, straight blow dry for long hair."],
      [f"{{man}} with {SHORT} swept up and back. {CHAIR} {CAPE} A stylist aims a black hair dryer at the front of his hair while a small round brush lifts it. Three-quarter view.",
       f"{{man}} with {MEDIUM}. {CHAIR} {CAPE} A stylist pulls a section at the side of his head straight with a paddle brush and follows it with a black hair dryer. Side view.",
       f"{{man}} with {LONG}. {CHAIR} {CAPE} A stylist stretches a long section of hair straight over a large round brush and dries it smooth with a black hair dryer. Side view."])
tiers("advance-blow-dry", "Advance Blow Dry", "Advance Blow Dry", "Outward / Inward Curls", ["Small", "Medium", "Long"],
      ["A blow dry that shapes short hair with lift and a curved finish.",
       "A blow dry that turns the ends of medium hair outward.",
       "A blow dry that curls the ends of long hair inward."],
      [f"{{man}} with {SHORT}, the front rolled up and back into a full rounded quiff around a round brush while a black hair dryer blows on it. {CHAIR} {CAPE} Three-quarter view.",
       f"{{man}} with {MEDIUM}. {CHAIR} {CAPE} A stylist rolls the ends at the side outward, away from his face, around a round brush under a black hair dryer; finished sections flick outward. Side view.",
       f"{{man}} with {LONG}. {CHAIR} {CAPE} A stylist rolls the ends of a long section inward, under, around a large round brush under a black hair dryer; finished sections curve softly inward at the shoulders. Side view."])
for svc, title, sub, slug, texts, scenes in [
    ("Ironing", "Ironing", "Flat Iron Straightening", "ironing",
     ["Flat-iron straightening for medium-length hair.", "Flat-iron straightening for long hair."],
     [f"{{man}} with {MEDIUM}. {CHAIR} {CAPE} A stylist clamps a thin section at the side of his head in a black flat iron and glides it down; the finished hair is sleek and straight. Sectioning clips on top. Side view.",
      f"{{man}} with {LONG}. {CHAIR} {CAPE} A stylist glides a black flat iron down a long section of hair held out with a comb; the finished hair hangs sleek and straight to the shoulders. Side view."]),
    ("Ironing Curls", "Ironing Curls", "Flat Iron Waves", "ironing-curls",
     ["Soft waves made with a flat iron on medium-length hair.", "Soft waves made with a flat iron on long hair."],
     [f"{{man}} with {MEDIUM} styled in loose waves. {CHAIR} {CAPE} A stylist turns a black flat iron half a twist around a section at the side of his head to form a wave. Side view.",
      f"{{man}} with {LONG} falling in soft bouncy waves. {CHAIR} {CAPE} A stylist twists a black flat iron around a long section and draws it down, leaving a loose curl. Side view."]),
    ("Tongs", "Tongs", "Curling Tong Styling", "tongs",
     ["Defined curls with a curling tong on medium-length hair.", "Defined curls with a curling tong on long hair."],
     [f"{{man}} with {MEDIUM} in defined curls. {CHAIR} {CAPE} A stylist winds a section at the side of his head around the barrel of a black curling tong. Side view.",
      f"{{man}} with {LONG} in round defined curls. {CHAIR} {CAPE} A stylist winds a long section around the barrel of a black curling tong held vertically; released curls hang beside it. Side view."]),
    ("Updo (Classic)", "Updo", "Classic", "updo-classic",
     ["A neat pinned-up bun for medium-length hair.", "A neat pinned-up bun for long hair."],
     [f"Back three-quarter view of {{man}} with medium-length black hair gathered into a small neat top knot at the crown. {CHAIR} A stylist's hands secure it with a hair pin.",
      f"Back three-quarter view of {{man}} with long black hair gathered into a smooth full bun at the back of his head. {CHAIR} A stylist's hands tuck in the last strand and fix it with a hair pin."]),
    ("Updo (Advance)", "Updo", "Advance", "updo-advance",
     ["A more detailed updo with twists for medium-length hair.", "A more detailed updo with braids for long hair."],
     [f"Back three-quarter view of {{man}} with medium-length black hair twisted back in two neat rolled sections along the sides and joined in a small knot at the crown. {CHAIR} A stylist's hands finish the twist.",
      f"Back three-quarter view of {{man}} with long black hair in two tight braids running back along the top of his head into a full braided bun. {CHAIR} A stylist's hands pin the bun."]),
]:
    for label, text, scene in zip(["Medium", "Long"], texts, scenes):
        add(f"{slug}--{label.lower()}", svc, label, title, f"{sub} · {label}", text, scene)

# ---------------------------------------------------------------- HAIR TREATMENTS
BRUSH = "a flat tint brush"
tiers("straightening-smoothening", "Straightening / Smoothening", "Straightening", "Smoothening Treatment", ["Small", "Medium", "Long"],
      ["Chemical smoothening for short hair, applied section by section.",
       "Chemical smoothening for medium-length hair.",
       "Chemical smoothening for long hair, sealed with a flat iron."],
      [f"{{man}} with short wavy black hair. {CHAIR} {CAPE} {GLOVES} brush a white smoothening cream onto a section on top of his head with {BRUSH}, a tail comb lifting the section. A black bowl of cream is held nearby.",
       f"{{man}} with {MEDIUM}, coated in white smoothening cream and combed straight down. {CHAIR} {CAPE} {GLOVES} comb the cream through a side section with a fine tail comb. Side view.",
       f"{{man}} with {LONG}, now very sleek, straight and glossy. {CHAIR} {CAPE} {GLOVES} glide a black flat iron down a thin section held out with a comb. Side view."])
tiers("rebonding", "Rebonding", "Rebonding", "Permanent Straightening", ["Small", "Medium", "Long"],
      ["Rebonding for short hair.", "Rebonding for medium-length hair.", "Rebonding for long hair, pressed pin-straight."],
      [f"{{man}} with short curly black hair on one side and freshly straightened sections on the other. {CHAIR} {CAPE} {GLOVES} apply white rebonding cream with {BRUSH} to a section held in pink sectioning clips.",
       f"Back view of {{man}} with {MEDIUM}. {CHAIR} {CAPE} His hair is laid flat on a clear plastic rebonding board held behind his neck while {GLOVES} brush white cream along it with {BRUSH}.",
       f"Back view of {{man}} with {LONG}, pin-straight and shining. {CHAIR} {CAPE} {GLOVES} press a thin section with a black flat iron; the finished hair hangs like a smooth sheet."])
tiers("keratin", "Keratin", "Keratin", "Smoothing Treatment", ["Small", "Medium", "Long"],
      ["Keratin smoothing for short hair.", "Keratin smoothing for medium-length hair.", "Keratin smoothing for long hair, with a glossy finish."],
      [f"{{man}} with short thick black hair. {CHAIR} {CAPE} {GLOVES} brush a clear, slightly golden keratin liquid from a small bowl onto a section on top of his head with {BRUSH}.",
       f"{{man}} with {MEDIUM}, damp with keratin solution. {CHAIR} {CAPE} {GLOVES} comb the product evenly through a side section with a wide-tooth comb. Side view.",
       f"{{man}} with {LONG}, extremely glossy and smooth. {CHAIR} {CAPE} {GLOVES} seal a section with a black flat iron, a faint wisp of steam rising from the plates. Side view."])
tiers("regrowth-straightening", "Re-Growth / Partial Straightening", "Re-Growth Straightening", "Roots Only", ["Short", "Medium", "Long"],
      ["Straightening of the new growth at the roots on short hair.",
       "Straightening of the new growth at the roots on medium hair.",
       "Straightening of the new growth at the roots on long hair."],
      [f"Close view of the top of the head of {{man}} with short hair, wavy at the roots and straight at the ends. {CHAIR} {CAPE} {GLOVES} apply white cream only to the first two centimetres at the roots with {BRUSH} along a parting.",
       f"{{man}} with {MEDIUM}, straight through the lengths with wavy new growth at the roots. {CHAIR} {CAPE} {GLOVES} part the hair with a tail comb and apply white cream to the root area only. Three-quarter view.",
       f"{{man}} with {LONG}, straight through the lengths. {CHAIR} {CAPE} The hair is parted in the middle and held in clips; {GLOVES} brush white cream on the roots only, leaving the long lengths clean. Three-quarter view."])
add("bond-strengthener-smoothening", "Add On Bond Strengthener (With Smoothening / Keratin)", None, "Bond Strengthener", "Add-On · Smoothening / Keratin",
    "A bond-strengthening step added to a smoothening or keratin service.",
    f"Close view of {GLOVES} squeezing a small measured dose of clear treatment from a plain white unlabelled bottle into a black mixing bowl of white smoothening cream, with {BRUSH} resting in the bowl. Behind, softly out of focus, {{man}} sits in a salon chair in a black cape.")
add("hair-botox", "Botox", None, "Hair Botox", "Deep Conditioning Treatment",
    "A rich conditioning treatment for softer, smoother, polished hair.",
    f"{{man}} with {MEDIUM}. {CHAIR} {CAPE} {GLOVES} smooth a thick pearly white treatment cream down a section of his hair with {BRUSH}; treated sections look sleek and glossy. Side view.")
add("bond-treatment", "Bond Treatment", None, "Bond Treatment", "Hair Repair",
    "A repair treatment for hair stressed by colour, heat or chemicals.",
    f"{{man}} with {MEDIUM}, slightly dry at the ends. {CHAIR} {CAPE} {GLOVES} apply a clear treatment from a plain white applicator bottle with a pointed nozzle along a section of hair, then comb it through with the other hand. Side view.")
add("dandruff-treatment", "Dandruff Treatment", None, "Dandruff Treatment", "Scalp Care",
    "A scalp-focused treatment for flaking and an unsettled scalp.",
    f"Close view from above of the head of {{man}} with short black hair. {CHAIR} {CAPE} {GLOVES} part the hair with a tail comb and run the pointed nozzle of a plain white applicator bottle along the parting, leaving a line of clear scalp lotion on the skin.")
add("head-massage-oil", "Head Massage - Oil", None, "Oil Head Massage", "Hair Wash Included",
    "A warm-oil scalp, neck and shoulder massage, followed by a wash.",
    f"{{man}} with short black hair shining with oil, eyes closed and face relaxed. {CHAIR} A dark towel is draped around his shoulders. A therapist standing behind him presses spread fingertips into his scalp. A small brass bowl of warm golden oil stands on the counter beside him. Front three-quarter view.")
add("moisturising-hair-spa", "Moisturising Hair Spa", None, "Moisturising Hair Spa", "Hair Spa",
    "A hydrating mask and scalp massage for dry or dull hair.",
    f"{{man}} with {MEDIUM}. {CHAIR} A dark towel around his shoulders. {GLOVES} brush a thick white moisturising spa cream onto a section of his hair with {BRUSH}; half of his hair is already coated white. A bowl of cream is on the counter.")
add("color-save-hair-spa", "Color Save", None, "Color Save", "Hair Spa for Coloured Hair",
    "A nourishing spa that keeps coloured hair glossy between visits.",
    f"{{man}} with medium-length hair coloured a warm chestnut brown. {CHAIR} A dark towel around his shoulders. {GLOVES} work a soft pink spa mask through the coloured lengths with their fingers. Side view.")
add("frizz-ease-hair-spa", "Frizz Ease", None, "Frizz Ease", "Hair Spa for Frizzy Hair",
    "A smoothing spa that makes frizzy hair softer and easier to manage.",
    f"{{man}} with thick, frizzy, wavy black medium-length hair. {CHAIR} A dark towel around his shoulders. A stylist's hands smooth a creamy white mask down one side with a wide-tooth comb; the treated side lies noticeably smoother than the frizzy untreated side.")
add("repair-rejuvenate-hair-spa", "Repair & Rejuvenate", None, "Repair & Rejuvenate", "Hair Spa for Damaged Hair",
    "A repairing mask with steam for brittle, tired hair.",
    f"{{man}} with his hair coated in a creamy mask and combed back, eyes closed. {CHAIR} A dark towel around his shoulders. A standing salon hair steamer with a clear dome hood is positioned over his head, a light mist of steam inside the hood.")
add("anti-hairfall-treatment", "Anti Hairfall Treatment", None, "Anti Hairfall Treatment", "Scalp Treatment",
    "A cleansing and nourishing scalp routine with massage for hair-fall concerns.",
    f"Close view from above of the crown of {{man}} with slightly thinning short black hair. {CHAIR} {CAPE} A therapist's hand holds a small glass dropper and places drops of clear serum on the scalp at the crown, while the fingertips of the other hand part the hair.")
add("anti-dandruff-treatment", "Anti Dandruff Treatment", None, "Anti Dandruff Treatment", "Scalp Treatment",
    "A scalp cleanse and soothing routine for flakes and itchiness.",
    f"Close view of the head of {{man}} with short black hair, sectioned with two clips. {CHAIR} {CAPE} {GLOVES} brush a pale green scalp mask along the exposed partings with a small brush from a bowl.")

# ---------------------------------------------------------------- HAIR COLOUR
GREY = "a South Indian man in his mid forties with short salt-and-pepper hair and a moustache"
BOWL = "a black tint bowl"
add("premium-color", "Premium Color", None, "Premium Color", "Grey Coverage",
    "Standard professional colour that blends away grey hair.",
    f"{GREY}, seen in three-quarter profile. {CHAIR} {CAPE} {GLOVES} brush dark brown colour cream onto the grey hair at his temple with {BRUSH}, holding {BOWL} in the other hand. Part of his hair is already covered with colour.")
add("premium-color-ammonia-free", "Premium Color Ammonia Free", None, "Premium Color", "Grey Coverage · Ammonia Free",
    "Grey coverage with a gentler-smelling ammonia-free colour.",
    f"A South Indian man in his early fifties with short mostly grey hair, clean shaven, calm expression. {CHAIR} {CAPE} {GLOVES} apply soft black colour cream along a parting on top of his head with {BRUSH}. View from slightly above.")
add("fashion-color", "Fashion Color", None, "Fashion Color", "Trend Shades",
    "Bold fashion shades worn as a style statement.",
    f"A young South Indian man of about twenty-four with a short textured haircut whose top is freshly coloured a deep burgundy red, sides natural black. {CHAIR} {CAPE} A stylist finishes drying the coloured top with a black hair dryer, fingers lifting the hair. Three-quarter view.")
tiers("creative-coloring", "Creative Coloring", "Creative Coloring", "Freehand Placement", ["Small", "Medium"],
      ["A small freehand panel of colour for an accent.", "A larger freehand section of colour for more contrast."],
      [f"{{man}} with short black hair. {CHAIR} {CAPE} {GLOVES} paint a copper colour onto one small section at the front of his fringe with {BRUSH}, the section resting on a strip of silver foil.",
       f"{{man}} with {MEDIUM}. {CHAIR} {CAPE} {GLOVES} paint an ash blonde lightener onto a wide panel of hair on top of his head, laid on a long sheet of silver foil; two finished foil packets sit beside it."])
tiers("streak", "Streak", "Streak", "Per Streak · Minimum 3", ["Small", "Medium"],
      ["A fine streak of colour, priced per streak.", "A medium streak of colour, priced per streak."],
      [f"Close view of the side of the head of {{man}} with short black hair. {CHAIR} {CAPE} {GLOVES} weave out one very fine strand with a tail comb and paint it with pale lightener over a narrow strip of silver foil.",
       f"Close view of the top of the head of {{man}} with black hair. {CHAIR} {CAPE} {GLOVES} paint a finger-width strand with pale lightener on a strip of silver foil; two folded foils are already in place."])
add("root-touch-up-ammonia", "Root Touch Up Ammonia (1 inch)", None, "Root Touch Up", "Up to 1 Inch · Ammonia",
    "Colour applied only to the first inch of regrowth at the roots.",
    f"Close view from above of the head of {GREY}, hair dark through the lengths with a clear band of grey regrowth at the roots. {CHAIR} {CAPE} {GLOVES} apply dark brown colour only to the root band along a centre parting with {BRUSH}.")
add("root-touch-up-ammonia-free", "Root Touch Up Ammonia Free (1 inch)", None, "Root Touch Up", "Up to 1 Inch · Ammonia Free",
    "Root regrowth covered with an ammonia-free colour.",
    f"Side view of a South Indian man in his late forties, hair dark with grey regrowth showing at the hairline and temple. {CHAIR} {CAPE} {GLOVES} apply dark colour only to the roots at the temple with {BRUSH}, a tail comb holding the hair back.")
for svc, slug, title, sub, texts, scenes in [
    ("Global Colour", "global-colour", "Global Colour", "All-Over Single Shade",
     ["One even shade from roots to ends on short hair.", "One even shade from roots to ends on medium hair.", "One even shade from roots to ends on long hair."],
     [f"{{man}} with short hair completely coated in dark brown colour cream and combed back flat. {CHAIR} {CAPE} {GLOVES} brush on the last strokes at the front hairline with {BRUSH}.",
      f"{{man}} with medium-length hair fully saturated with rich brown colour cream. {CHAIR} {CAPE} {GLOVES} comb the colour through the lengths at the side with a wide-tooth comb.",
      f"Back view of {{man}} with long hair fully coated in brown colour cream, divided into four clipped sections. {CHAIR} {CAPE} {GLOVES} brush colour down the last loose section with {BRUSH}."]),
    ("Global Fashion Colour", "global-fashion-colour", "Global Fashion Colour", "All-Over Fashion Shade",
     ["A bold all-over fashion shade on short hair.", "A bold all-over fashion shade on medium hair.", "A bold all-over fashion shade on long hair."],
     [f"A young South Indian man with a short textured haircut coloured an even ash grey silver all over. {CHAIR} {CAPE} A stylist's fingers arrange the front. Three-quarter view.",
      f"A young South Indian man with medium-length hair coloured an even deep wine red all over, freshly dried and glossy. {CHAIR} {CAPE} A stylist runs a comb through the side. Side view.",
      f"A young South Indian man with long shoulder-length hair coloured an even deep midnight blue all over. {CHAIR} {CAPE} A stylist holds the lengths out to show the colour. Side view."]),
    ("Global Ammonia Free Colour", "global-ammonia-free-colour", "Global Colour", "All-Over Shade · Ammonia Free",
     ["An even all-over colour with an ammonia-free formula on short hair.", "An even all-over colour with an ammonia-free formula on medium hair.", "An even all-over colour with an ammonia-free formula on long hair."],
     [f"{{man}} with freshly coloured short hair in an even natural soft black, glossy and neatly styled. {CHAIR} {CAPE} A stylist checks the finish at the side with a comb. Three-quarter view.",
      f"{{man}} with freshly coloured medium-length hair in an even dark chocolate brown. {CHAIR} {CAPE} A stylist dries it with a black hair dryer and a brush. Side view.",
      f"{{man}} with freshly coloured long hair in an even dark brown, smooth and shining. {CHAIR} {CAPE} A stylist combs it straight down his back. Back three-quarter view."]),
    ("Global Fashion Colour Ammonia Free", "global-fashion-colour-ammonia-free", "Global Fashion Colour", "All-Over Fashion Shade · Ammonia Free",
     ["An all-over fashion shade with an ammonia-free formula on short hair.", "An all-over fashion shade with an ammonia-free formula on medium hair.", "An all-over fashion shade with an ammonia-free formula on long hair."],
     [f"A young South Indian man with a short haircut coloured an even warm copper all over. {CHAIR} {CAPE} A stylist's hands shape the top. Three-quarter view.",
      f"A young South Indian man with medium-length hair coloured an even golden caramel brown all over. {CHAIR} {CAPE} A stylist lifts the lengths with a comb. Side view.",
      f"A young South Indian man with long hair coloured an even dark plum violet all over. {CHAIR} {CAPE} A stylist smooths the lengths with both hands. Back three-quarter view."]),
    ("Global Colour + Highlights", "global-colour-highlights", "Global Colour + Highlights", "Base Shade with Highlights",
     ["An all-over base colour with lighter highlights on short hair.", "An all-over base colour with lighter highlights on medium hair.", "An all-over base colour with lighter highlights on long hair."],
     [f"{{man}} with short dark brown hair. {CHAIR} {CAPE} Several small folded silver foil packets stand in rows across the top of his head while {GLOVES} paint lightener onto one more strand on foil.",
      f"{{man}} with medium-length dark brown hair showing fine caramel highlights through the top, freshly dried. {CHAIR} {CAPE} A stylist separates the highlighted strands with a tail comb. Side view.",
      f"Back view of {{man}} with long dark brown hair showing soft honey highlights through the lengths. {CHAIR} {CAPE} A stylist fans the hair out over one hand to show the highlights."]),
    ("Full Streaking / Creative Colour", "full-streaking", "Full Streaking", "Creative Colour · Whole Head",
     ["Streaks and creative colour worked through the whole head, short hair.", "Streaks and creative colour worked through the whole head, medium hair.", "Streaks and creative colour worked through the whole head, long hair."],
     [f"{{man}} with short hair, his whole head covered in neat rows of small folded silver foil packets. {CHAIR} {CAPE} {GLOVES} fold the last foil at the front.",
      f"{{man}} with medium-length black hair streaked all over with many fine ash blonde strands. {CHAIR} {CAPE} A stylist lifts the top with a comb to show the streaks. Three-quarter view.",
      f"Back view of {{man}} with long black hair, the whole head layered with long silver foil packets in tidy rows from crown to nape. {CHAIR} {CAPE} {GLOVES} place another foil."]),
]:
    tiers(slug, svc, title, sub, ["Short", "Medium", "Long"], texts, scenes)
tiers("hair-streaking", "Hair Streaking", "Hair Streaking", "Per Streak · Minimum 3", ["Small", "Medium", "Large"],
      ["Thin colour streaks, priced per streak.", "Medium colour streaks, priced per streak.", "Bold, wide colour streaks, priced per streak."],
      [f"{{man}} with short black hair and three very thin golden blonde streaks through the front. {CHAIR} {CAPE} A stylist isolates one thin streak with a tail comb. Close three-quarter view.",
       f"{{man}} with medium-length black hair and three finger-width light brown streaks at the front and side. {CHAIR} {CAPE} A stylist holds one streak out between two fingers. Side view.",
       f"{{man}} with medium-length black hair and three bold, wide blonde streaks through the top. {CHAIR} {CAPE} A stylist combs the hair back to show the wide streaks. Three-quarter view."])
add("bond-strengthener-colour", "Add On Bond Strengthener (With Hair Color)", None, "Bond Strengthener", "Add-On · Hair Colour",
    "A bond-strengthening step mixed into a colour service.",
    f"Close view of {GLOVES} stirring dark brown colour cream in {BOWL} with {BRUSH} while a small plain white unlabelled bottle of clear additive stands open next to the bowl on a salon trolley. Behind, softly out of focus, {{man}} sits in a salon chair in a black cape.")
add("hair-color-premium", "Hair Color", None, "Hair Color", "Premium",
    "A full premium colour service with a glossy, even result.",
    f"{{man}} with freshly coloured, glossy dark brown hair, neatly styled, looking at his reflection. {CHAIR} {CAPE} A stylist standing behind him holds a round hand mirror up behind his head to show the back. Front three-quarter view with the salon mirror edge visible.")
add("hair-touch-up", "Hair Touch Up", None, "Hair Touch Up", "Colour Refresh",
    "A colour refresh where regrowth and hairline need renewing.",
    f"Close side view of {GREY}. {CHAIR} {CAPE} {GLOVES} dab dark colour onto the grey sideburn and hairline in front of his ear with a small narrow tint brush.")
add("balayage", "Balayage Hair Color", None, "Balayage", "Hand-Painted Colour",
    "Freehand lightening for a soft, graduated, sun-kissed effect.",
    f"{{man}} with medium-length dark brown hair. {CHAIR} {CAPE} {GLOVES} rest a section of hair on a flat black balayage paddle board and sweep pale lightener onto the mid-lengths and ends in soft freehand strokes with a brush, leaving the roots dark.")

# ---------------------------------------------------------------- FACIALS
FB = "FACIALS"
THER = "A therapist's hands"
for slug, svc, variant, title, sub, text, scene in [
    ("cleanup", "Cleanup", "Cleanup", "Cleanup", "Facial", "A quick deep cleanse to clear dirt, oil and dead skin.",
     f"{{man}}. {BED} {THER} wipe a white cleansing foam from his cheek with two round facial sponges."),
    ("cleanup--acne", "Cleanup", "Clean Up (Acne)", "Clean Up", "Acne Care", "A cleanup tailored to oily, acne-prone skin.",
     f"A young South Indian man of about twenty with a few small acne spots on his cheeks. {BED} {THER} dab a clear green gel onto individual spots on his cheek with a cotton bud."),
    ("fruit-blaster", "Fruit Blaster", None, "Fruit Blaster", "Fruit Facial", "A fruit-based facial for a fresh, bright look.",
     f"{{man}}. {BED} His face is covered with a smooth orange papaya-coloured fruit mask, eyes and lips left clear. {THER} brush on the last strokes with a fan brush. A small plate of sliced papaya and orange sits on the trolley beside him."),
    ("chocoholic", "Chocoholic", None, "Chocoholic", "Chocolate Facial", "A chocolate-based facial that leaves skin soft.",
     f"{{man}}. {BED} {THER} paint a glossy dark chocolate brown mask across his cheek with a flat brush; half of his face is already covered. A small bowl of the brown mask is held in the other hand."),
    ("detan-100", "Detan 100", None, "Detan 100", "De-Tan Facial", "A facial that lifts surface tan for a more even tone.",
     f"{{man}} with sun-tanned skin. {BED} His face and neck are covered in a thick creamy off-white de-tan pack, eyes and lips left clear. {THER} smooth the pack along his jaw with a spatula."),
    ("omg-charcoal", "OMG Charcoal", None, "OMG Charcoal", "Charcoal Facial", "A charcoal mask facial that draws out oil and impurities.",
     f"{{man}}. {BED} His face is covered with a matte black charcoal mask, eyes and lips left clear. {THER} begin to peel the black mask up from his chin in one sheet."),
    ("gold-and-glow", "Gold & Glow", None, "Gold & Glow", "Gold Facial", "A gold mask facial for a warm glow.",
     f"{{man}}. {BED} {THER} brush a shimmering metallic gold mask across his forehead and cheek with a flat brush; the gold catches the light."),
    ("him", "HIM", None, "HIM", "Men's Facial", "A facial designed for men's thicker, oilier skin.",
     f"{{man}} with light stubble. {BED} {THER} massage a white cleansing lather over his cheeks and jaw with firm upward strokes of both hands."),
    ("naturals-brightening", "Naturals Brightening", None, "Naturals Brightening", "Brightening Facial", "A brightening facial for dull, uneven skin.",
     f"{{man}}. {BED} {THER} massage a light white brightening cream into his cheeks with the fingertips of both hands; his skin looks fresh and even."),
    ("dead-sea-hydration", "Dead Sea Hydration", None, "Dead Sea Hydration", "Mineral Facial", "A mineral mud facial that hydrates and refreshes.",
     f"{{man}}. {BED} His face is covered with a smooth grey-green mineral mud mask, eyes and lips left clear. {THER} spread the mud on his neck with a spatula. A small bowl of coarse sea salt sits on the trolley."),
    ("sensi-glow", "Sensi Glow", None, "Sensi Glow", "Sensitive Skin Facial", "A gentle, calming facial for sensitive skin.",
     f"{{man}}. {BED} A thin clear soothing gel covers his face. {THER} roll a green jade facial roller gently up his cheek."),
    ("naturals-age-reversal", "Naturals Age Reversal", None, "Naturals Age Reversal", "Anti-Ageing Facial", "A firming facial for fine lines and tired skin.",
     f"A South Indian man in his late forties with a few fine lines and greying temples. {BED} {THER} perform a lifting massage, both palms sweeping upward from his jaw to his temples over a thin layer of serum."),
    ("skin-brightening", "Skin Brightening", None, "Skin Brightening", "Radiance Facial", "A radiance facial with a brightening serum and mask.",
     f"{{man}}. {BED} A therapist holds a glass dropper above his cheek and lets a drop of golden vitamin C serum fall onto his skin, the other hand resting at his temple."),
    ("fruity-marmalade", "Fruity Marmalade", None, "Fruity Marmalade", "Fruit Gel Facial", "A fruit-gel facial that leaves skin soft and dewy.",
     f"{{man}}. {BED} {THER} spread a translucent glossy orange jelly mask over his cheek with a spatula; half of his face is covered in the shiny amber gel."),
    ("7-step-derma-ice", "7 Step Derma Ice", None, "7 Step Derma Ice", "Cooling Facial", "A seven-step cooling facial that soothes and tightens.",
     f"{{man}}. {BED} A therapist glides two clear glass ice globes filled with pale blue liquid over his cheeks, one in each hand; his skin has a cool dewy sheen."),
    ("ultimo-gold", "Ultimo Gold", None, "Ultimo Gold", "24K Gold Facial", "A premium gold-leaf facial for luminous skin.",
     f"{{man}}. {BED} Thin square sheets of real gold leaf are laid over his forehead and cheeks. A therapist presses another gold leaf sheet onto his cheek with fine tweezers."),
    ("beauty-and-glow", "Beauty & Glow", None, "Beauty & Glow", "Premium Glow Facial", "A premium multi-step facial for visible glow.",
     f"{{man}}. {BED} A therapist moves a small handheld ultrasonic facial wand with a flat metal head across his cheek over a clear serum; his skin looks luminous."),
    ("illuminating-gojiberry", "Illuminating Facial with Gojiberry", None, "Illuminating Facial", "With Gojiberry", "An illuminating facial with a goji-berry mask.",
     f"{{man}}. {BED} His face is covered in a soft berry-red cream mask, eyes and lips left clear. {THER} smooth it with a fan brush. A small white bowl of dried red goji berries sits on the trolley beside him."),
    ("normal-facial", "Normal Facial", None, "Normal Facial", "Classic Facial", "A classic facial with cleansing, massage and a pack.",
     f"{{man}}. {BED} {THER} massage a white cream over his forehead with both thumbs moving outward from the centre."),
    ("o3-very-very-spl", "O3 Very Very Spl", None, "O3 Very Very Spl", "Signature Facial", "A signature brightening facial with a peel-off mask.",
     f"{{man}}. {BED} His face is covered with a smooth pearl-white rubbery peel-off mask, eyes and lips left clear. {THER} lift the edge of the mask at his jaw, peeling it away in one piece."),
    ("dipigmentone-facial", "Dipigmentone Facial", None, "Dipigmentone Facial", "Pigmentation Care", "A facial that targets dark patches and uneven tone.",
     f"{{man}} with slightly darker patches of pigmentation on his cheekbones. {BED} A therapist applies a white cream precisely onto the darker patch on his cheek with a small brush."),
    ("lotus-preservative-facial", "Lotu's Preservative Facial", None, "Lotu's Preservative Facial", "Premium Facial", "A premium facial with a rich nourishing mask.",
     f"{{man}}. {BED} His face is covered in a pale pink cream mask, eyes and lips left clear. {THER} place cool cotton pads over his closed eyes. A single pink lotus flower floats in a small bowl of water on the trolley beside him."),
]:
    add(slug, svc, variant, title, sub, text, scene)
for label, text, scene in [
    ("Rejuvenate", "An add-on rejuvenating mask applied during a facial.",
     f"{{man}}. {BED} {THER} spread a cool mint-green rubber mask over his cheek with a spatula; the mask is thick and smooth."),
    ("Bright", "An add-on brightening mask applied during a facial.",
     f"{{man}}. {BED} A therapist lays a white cotton sheet mask over his face, smoothing it down at the forehead."),
    ("Gold", "An add-on gold mask applied during a facial.",
     f"{{man}}. {BED} A therapist peels a shiny gold peel-off mask up from his cheek, the thin gold film stretching away from the skin."),
]:
    add(f"add-on-mask--{label.lower()}", "Add On Mask", label, f"{label} Mask", "Facial Add-On", text, scene)
for label, slug, text, scene in [
    ("Neck / Elbow", "neck-elbow", "Brightening care for the darker skin of the neck and elbows.",
     f"Close view of the bent elbow of {{man}} resting on a white towel on a spa bed. {THER} brush a creamy white brightening pack over the elbow with a small flat brush."),
    ("Under Eye", "under-eye", "Brightening care for dark circles under the eyes.",
     f"Close view of the face of {{man}}. {BED} Two curved translucent gold under-eye gel patches sit under his closed eyes. A therapist's fingertip presses one patch gently into place."),
    ("Underarm", "underarm", "Brightening care for darker underarm skin.",
     f"{{man}} lying on a spa bed in a white towel wrap, one arm raised and resting behind his head. {THER} brush a creamy white brightening pack over his underarm with a flat brush. Side view cropped at the chest."),
]:
    add(f"add-on-skin-care--{slug}", "Add On Skin Care - Brightening", label, f"{label} Brightening", "Skin Care Add-On", text, scene)

# ---------------------------------------------------------------- WAXING
SPABED = "lying on a spa bed covered with a white sheet"
WAX = "warm golden honey-coloured wax"
add("under-arms-wax-rica", "Under Arms Wax - Rica (No Off)", None, "Under Arms Wax", "Rica",
    "Underarm waxing with gentle Rica wax.",
    f"{{man}} {SPABED} in a white towel wrap, one arm raised behind his head. {THER} in gloves spread creamy white wax over his underarm with a wooden spatula. Side view cropped at the chest.")
add("under-arms-wax-brazilian", "Under Arms Wax - Brazilian (No Off)", None, "Under Arms Wax", "Brazilian",
    "Underarm waxing with stripless Brazilian hard wax.",
    f"{{man}} {SPABED} in a white towel wrap, one arm raised behind his head. {THER} in gloves lift the edge of a thick patch of set purple hard wax on his underarm, peeling it without a strip. Side view cropped at the chest.")
add("hand-wax-full", "Hand Wax Full", None, "Hand Wax", "Full Arms",
    "Waxing of the full arm from shoulder to wrist.",
    f"{{man}} seated beside a waxing trolley, one bare arm stretched out on a white towel. {THER} in gloves spread {WAX} along his forearm with a wooden spatula; a white cloth wax strip lies ready. A wax heater is on the trolley.")
add("leg-full-wax", "Leg Full Wax", None, "Leg Wax", "Full Legs",
    "Waxing of the full leg from thigh to ankle.",
    f"{{man}} {SPABED} wearing dark shorts, legs stretched out. {THER} in gloves press a white cloth wax strip onto his shin over {WAX}, ready to pull. View from the foot of the bed.")
for label, slug, text, scene in [
    ("Full Arms", "full-arms", "Liposoluble waxing of the full arms.",
     f"{{man}} seated, one bare arm held out straight. {THER} in gloves spread {WAX} from his shoulder down to his wrist with a wooden spatula."),
    ("Half Arms", "half-arms", "Liposoluble waxing of the forearms.",
     f"Close view of the forearm of {{man}} resting on a white towel. {THER} in gloves pull a white cloth wax strip off the forearm, from wrist toward elbow."),
    ("Full Legs", "full-legs", "Liposoluble waxing of the full legs.",
     f"{{man}} {SPABED} wearing dark shorts. {THER} in gloves spread {WAX} along his thigh with a wooden spatula; his lower leg already looks smooth. Side view of both legs."),
    ("Half Legs", "half-legs", "Liposoluble waxing of the lower legs.",
     f"Close view of the lower legs of {{man}} {SPABED}. {THER} in gloves smooth a white cloth wax strip down his calf below the knee."),
    ("Full Waxing (FA + FL)", "full-arms-legs", "Liposoluble waxing of both full arms and full legs.",
     f"{{man}} {SPABED} wearing dark shorts and a white towel over his torso, arms at his sides. One therapist's gloved hands spread {WAX} on his forearm while a wax strip is pressed on his shin. Wide view of arms and legs."),
    ("Full Back / Front", "full-back-front", "Liposoluble waxing of the full back or the chest.",
     f"{{man}} lying on his back on a spa bed, bare chested with a white towel at his waist. {THER} in gloves spread {WAX} across his chest with a wooden spatula. View from the side."),
    ("Full Back / Midriff", "full-back-midriff", "Liposoluble waxing of the full back or the midriff.",
     f"{{man}} lying face down on a spa bed, bare back, a white towel at his waist. {THER} in gloves press a white cloth wax strip across his upper back. View from the side."),
    ("Full Body Waxing (FA + FL + FF + FB)", "full-body", "Liposoluble waxing of arms, legs, front and back.",
     f"{{man}} lying face down on a spa bed, a white towel across his hips, back and legs bare. {THER} in gloves spread {WAX} along his shoulder blade; a wax heater and a stack of white strips are on the trolley. Wide view along the length of his body."),
]:
    add(f"liposoluble-waxing--{slug}", "Liposoluble Waxing", label, label.split(" (")[0], "Liposoluble Waxing", text, scene)
add("cartridge-waxing", "Cartridge Waxing - Full Arms & Full Legs", None, "Cartridge Waxing", "Full Arms & Full Legs",
    "Roll-on cartridge waxing for arms and legs.",
    f"{{man}} seated, one bare arm stretched out on a white towel. {THER} in gloves roll a hand-held roll-on wax cartridge applicator along his forearm, leaving a thin even band of golden wax.")
for label, slug, text, scene in [
    ("Upper Lip", "upper-lip", "Stripless peel-off wax for the upper lip.",
     f"Close view of the face of a clean-shaven {{man}} lying on a spa bed. {THER} in gloves spread a small band of pale blue hard wax above his upper lip with a thin wooden stick."),
    ("Chin", "chin", "Stripless peel-off wax for the chin.",
     f"Close view of the face of a clean-shaven {{man}} lying on a spa bed, chin lifted. {THER} in gloves peel a small patch of set pale blue hard wax off his chin."),
    ("Face", "face", "Stripless peel-off wax for the face.",
     f"Close view of the face of a clean-shaven {{man}} lying on a spa bed with a towel headband. {THER} in gloves spread pale blue hard wax over his upper cheek beside the sideburn with a wooden stick."),
    ("Under Arms", "under-arms", "Stripless peel-off wax for the underarms.",
     f"{{man}} {SPABED} in a white towel wrap, one arm raised behind his head. {THER} in gloves spread pale blue hard wax over his underarm with a wooden spatula. Side view cropped at the chest."),
]:
    add(f"peel-off-wax--{slug}", "Peel Off Wax", label, label, "Peel Off Wax", text, scene)

# ---------------------------------------------------------------- DETAN / BLEACH
PACK = "a thick creamy off-white de-tan pack"
for label, slug, title, text, scene in [
    ("Upper Lip", "upper-lip", "Upper Lip", "De-tan or bleach for the upper lip area.",
     f"Close view of the face of a clean-shaven {{man}} lying on a spa bed. A neat band of {PACK} covers the skin above his upper lip; a therapist's hand finishes it with a small brush."),
    ("Underarms", "underarms", "Underarms", "De-tan or bleach for the underarms.",
     f"{{man}} {SPABED} in a white towel wrap, one arm raised behind his head. {THER} brush {PACK} over his underarm. Side view cropped at the chest."),
    ("Feet", "feet", "Feet", "De-tan or bleach for the feet.",
     f"Close view of the bare feet of {{man}} resting on a white towel on a pedicure footrest. {THER} brush {PACK} over the top of one foot; the other foot shows a clear sandal tan line."),
    ("Face & Neck", "face-neck", "Face & Neck", "De-tan or bleach for the face and neck.",
     f"{{man}}. {BED} His face and neck are covered in {PACK}, eyes and lips left clear. {THER} brush the pack down the side of his neck."),
    ("Face, Neck & Blouse Line", "face-neck-chest", "Face, Neck & Neckline", "De-tan or bleach for the face, neck and upper chest.",
     f"{{man}}. {BED} The towel is folded low so his upper chest is bare. His face, neck and upper chest down to the collarbone line are covered in {PACK}. {THER} brush the pack across his collarbone."),
    ("Half Arms", "half-arms", "Half Arms", "De-tan or bleach for the forearms.",
     f"Close view of the forearm of {{man}} resting on a white towel. {THER} brush {PACK} from his wrist up to the elbow; the untreated upper arm looks visibly more tanned."),
    ("Full Arms", "full-arms", "Full Arms", "De-tan or bleach for the full arms.",
     f"{{man}} seated in a white salon robe with one sleeve rolled to the shoulder, arm stretched out on a towel. The whole arm from shoulder to wrist is coated in {PACK}; a therapist's hands brush on the last strokes."),
    ("Half Legs", "half-legs", "Half Legs", "De-tan or bleach for the lower legs.",
     f"Close view of the lower legs of {{man}} {SPABED}. Both shins from knee to ankle are coated in {PACK}; a therapist's hands brush the pack onto one calf."),
    ("Full Legs", "full-legs", "Full Legs", "De-tan or bleach for the full legs.",
     f"{{man}} {SPABED} wearing dark shorts. Both legs from thigh to ankle are coated in {PACK}; a therapist's hands brush the pack along one thigh. View from the foot of the bed."),
    ("Midriff", "midriff", "Midriff", "De-tan or bleach for the stomach area.",
     f"{{man}} lying on his back on a spa bed, a white towel across his chest and another at his waist, stomach bare. {THER} brush {PACK} across his stomach."),
    ("Half Back or Front", "half-back-front", "Half Back / Front", "De-tan or bleach for the upper back or chest.",
     f"{{man}} lying face down on a spa bed, a white towel across his lower back. His upper back and shoulders are coated in {PACK}; a therapist's hands brush it across one shoulder blade."),
    ("Full Back or Front", "full-back-front", "Full Back / Front", "De-tan or bleach for the full back or front.",
     f"{{man}} lying face down on a spa bed, a white towel at his waist. His entire back from neck to waist is coated in {PACK}; a therapist's hands brush it down the lower back. View from the side."),
    ("Full Body", "full-body", "Full Body", "De-tan or bleach for the whole body.",
     f"{{man}} lying face down on a spa bed, a white towel across his hips. His back, arms and legs are all coated in {PACK}; a therapist's hands brush it along one calf. Wide view along the length of his body."),
]:
    add(f"detan-bleach--{slug}", "Detan / Bleach", label, title, "De-Tan / Bleach", text, scene)

# ---------------------------------------------------------------- THREADING
THREAD = "holds a taut white cotton thread twisted in the middle between both hands"
for label, slug, area, text in [
    ("Eyebrow", "eyebrow", "pressed along the lower edge of his eyebrow, shaping it", "Thread shaping for clean, even eyebrows."),
    ("Upper Lip", "upper-lip", "pressed against the skin above his upper lip", "Threading to clear fine hair above the upper lip."),
    ("Lower Lip", "lower-lip", "pressed against the skin just below his lower lip", "Threading to clear fine hair below the lower lip."),
    ("Chin", "chin", "pressed against his chin, his head tilted back", "Threading to clear stray hair on the chin."),
    ("Forehead", "forehead", "pressed against his forehead near the hairline", "Threading to clear fine hair on the forehead."),
    ("Face Sides", "face-sides", "pressed against his upper cheek above the beard line", "Threading to clean the upper cheeks and sides of the face."),
    ("Full Face", "full-face", "pressed against his cheek, with his whole face evenly lit and in view", "Threading for the whole face in one sitting."),
]:
    clean = "clean-shaven " if slug in ("upper-lip", "lower-lip", "chin") else ""
    add(f"threading--{slug}", "Threading", label, label, "Threading", text,
        f"Close view of the face of a {clean}{{man}} leaning back in a salon chair with his eyes closed. A therapist {THREAD}, the twisted part {area}. Her hands and the thread are sharp and clearly visible.")

# ---------------------------------------------------------------- NAILS
MANI = "Close view of the hands of {man} resting on a white towel on a manicure table."
PEDI = "Close view of the bare feet of {man}, trousers rolled to the knee, at a pedicure station."
for name, slug, mani_text, mani_scene, pedi_text, pedi_scene in [
    ("Cocoa Butter", "cocoa-butter", "An everyday manicure finished with rich cocoa butter.",
     f"{MANI} {THER} massage a pale cream cocoa butter into one of his hands. A small dish of cocoa butter and a few cocoa beans sit beside a nail file.",
     "An everyday pedicure finished with rich cocoa butter.",
     f"{PEDI} One foot rests on a towelled footrest while {THER.lower()} massage pale cocoa butter cream into it; the other foot soaks in a white pedicure tub of warm water."),
    ("Coffee & Creme", "coffee-creme", "A manicure with a coffee scrub and cream massage.",
     f"{MANI} {THER} rub a dark brown coffee scrub over the back of one hand. A small bowl of ground coffee scrub and a dish of white cream sit on the table.",
     "A pedicure with a coffee scrub and cream massage.",
     f"{PEDI} {THER} rub a dark brown coffee scrub over the top of one foot resting on a towelled footrest. A bowl of coffee scrub is beside the white pedicure tub."),
    ("Dead Sea", "dead-sea", "A manicure with a Dead Sea mineral soak and scrub.",
     f"{MANI} One hand soaks in a small white bowl of water with coarse white sea salt crystals while {THER.lower()} push back the cuticles of the other hand with a wooden stick.",
     "A pedicure with a Dead Sea mineral soak and scrub.",
     f"{PEDI} Both feet soak in a white pedicure tub of water with coarse sea salt crystals; {THER.lower()} lift one foot and scrub the heel with a foot file."),
    ("Organic Spa", "organic-spa", "A spa manicure with a herbal scrub and long massage.",
     f"{MANI} {THER} smooth a pale green herbal mask over the back of one hand with a small brush. Fresh green leaves and a bowl of the mask sit on the table.",
     "A spa pedicure with a herbal scrub and long massage.",
     f"{PEDI} One foot rests on a towelled footrest coated in a pale green herbal mask applied by {THER.lower()} with a brush; fresh green leaves float in the white pedicure tub."),
    ("Crystal Spa", "crystal-spa", "A premium spa manicure with crystal salts.",
     f"{MANI} One hand soaks in a clear glass bowl of water with pink crystal salts while {THER.lower()} file the nails of the other hand with a nail file.",
     "A premium spa pedicure with crystal salts.",
     f"{PEDI} Both feet soak in a white pedicure tub of water with pink crystal salts; {THER.lower()} hold one foot above the water and buff the nails."),
    ("Ice Cream", "ice-cream", "The most indulgent manicure, with a dessert-themed scrub and mask.",
     f"{MANI} {THER} massage a fluffy pastel pink whipped cream mask over one hand. A small bowl holding three pastel scoops of scrub that look like ice cream sits on the table.",
     "The most indulgent pedicure, with a dessert-themed scrub and mask.",
     f"{PEDI} One foot rests on a towelled footrest covered in a fluffy pastel pink whipped mask applied by {THER.lower()}; a small bowl with pastel scoops of scrub that look like ice cream is beside the white pedicure tub."),
]:
    add(f"{slug}-manicure", f"{name} Manicure", None, f"{name} Manicure", "Manicure", mani_text, mani_scene)
    add(f"{slug}-pedicure", f"{name} Pedicure", None, f"{name} Pedicure", "Pedicure", pedi_text, pedi_scene)
for label, text, scene in [
    ("Normal", "A complete pedicure: soak, nail care, scrub and massage.",
     f"{PEDI} Both feet soak in a white pedicure tub of clear warm water; {THER.lower()} trim a toenail of one lifted foot with a nail clipper."),
    ("Luxury", "A longer pedicure with a mask and extended massage.",
     f"{PEDI} One foot rests on a towelled footrest wrapped in a warm white towel; {THER.lower()} massage the other foot with cream using both thumbs on the sole. A lit candle and rolled towels are beside the tub."),
    ("Hill", "The top pedicure tier, with intensive care for hard, cracked heels.",
     f"{PEDI} {THER} hold one foot and smooth the heel with a steel foot file; the heel looks clean and smooth. The other foot rests on a towel."),
]:
    add(f"pedicure-gents-ladies--{label.lower()}", "Pedicure (Gents & Ladies Both)", label, "Pedicure", f"Gents & Ladies · {label}", text, scene)
for label, text, scene in [
    ("Normal", "A complete manicure: nail shaping, cuticle care and massage.",
     f"{MANI} {THER} file the nails of one hand with a nail file; the other hand rests flat on the towel."),
    ("Luxury", "A longer manicure with a mask and extended massage.",
     f"{MANI} One hand is wrapped in a warm white towel; {THER.lower()} massage the other hand and wrist with cream using both thumbs."),
    ("Hill", "The top manicure tier, with intensive care for rough, dry hands.",
     f"{MANI} {THER} slide a clear plastic paraffin treatment glove onto one of his hands, which is coated in a thick white mask; the other hand rests on the towel."),
]:
    add(f"minicure-gents-ladies--{label.lower()}", "Minicure (Gents & Ladies Both)", label, "Minicure", f"Gents & Ladies · {label}", text, scene)
add("change-of-nail-polish", "Change of Nail Polish", None, "Change of Nail Polish", "Nails",
    "Old polish removed and a fresh coat applied.",
    f"{MANI} {THER} paint a clear glossy top coat onto one of his short neat nails with a polish brush, holding his finger steady.")
add("cut-and-file", "Cut & File", None, "Cut & File", "Nails",
    "Nails trimmed to length and filed into a neat shape.",
    f"{MANI} {THER} trim one of his fingernails with a steel nail clipper; a nail file lies on the towel.")
add("french-polish", "French Polish (Fingers / Toes)", None, "French Polish", "Fingers / Toes",
    "A natural base with a clean white tip.",
    f"{MANI} His short nails have a natural pink base and thin clean white tips. {THER} paint the white tip on one nail with a fine brush.")
add("nail-art--fingers", "Nail Art", "Fingers", "Nail Art", "Fingers",
    "Hand-painted designs on the fingernails.",
    f"{MANI} His short nails are painted matte black, and {THER.lower()} paint a thin silver geometric line on one nail with a very fine nail art brush.")
add("nail-art--toes", "Nail Art", "Toes", "Nail Art", "Toes",
    "Hand-painted designs on the toenails.",
    f"Close view of one bare foot of {{man}} resting on a white towel on a pedicure footrest, toe separators between the toes. The toenails are painted matte black and {THER.lower()} paint a thin silver line on the big toenail with a very fine brush.")
add("gel-polish", "Gel Polish (Fingers / Toes)", None, "Gel Polish", "Fingers / Toes",
    "Long-lasting gel colour cured under a lamp.",
    f"{MANI} One hand with glossy clear gel nails rests inside a small white LED nail lamp glowing soft violet; {THER.lower()} paint gel on a nail of the other hand.")
add("gel-polish-removal", "Removal of Gel Polish", None, "Gel Polish Removal", "Nails",
    "Gel polish softened and removed without damaging the nail.",
    f"{MANI} Each fingertip of one hand is wrapped in a small square of silver foil over a cotton pad; {THER.lower()} gently scrape softened gel off a nail of the other hand with a cuticle pusher.")
add("heel-peel", "Heel Peel", None, "Heel Peel", "Foot Treatment",
    "A peeling treatment that smooths hard, rough heels.",
    f"Close view of the heel of {{man}}, his foot resting on a white towel on a pedicure footrest. {THER} in gloves brush a clear peeling gel over the rough heel; a foot file lies on the towel.")

# ---------------------------------------------------------------- BODY TREATMENTS
PRONE = "{man} lying face down on a spa massage bed, a white towel across his hips, back bare"
for slug, svc, title, sub, text, scene in [
    ("cocoa-butter-therapy", "Cocoa Butter Therapy", "Cocoa Butter Therapy", "Body Massage", "A relaxing full-body massage with warm cocoa butter.",
     f"{PRONE}. {THER} glide both palms up his back, which shines with a pale cocoa butter cream. A small bowl of cocoa butter sits on a wooden tray beside the bed."),
    ("aroma-oil-therapy", "Aroma Oil Therapy", "Aroma Oil Therapy", "Body Massage", "A relaxing full-body massage with aromatic oils.",
     f"{PRONE}. {THER} press along his oiled shoulders with both thumbs. A small amber glass bottle of oil and a lit candle sit on a wooden tray beside the bed."),
    ("back-polish", "Back Polish", "Back Polish", "D-Tan · Polish · Mask · Therapy", "De-tan, exfoliating polish, mask and massage for the back.",
     f"{PRONE}. {THER} rub a grainy cream body scrub in circles over his upper back."),
    ("hand-polish", "Hand Polish (FA + UA)", "Hand Polish", "Full Arms & Underarms", "De-tan, polish, wrap and massage for the arms and underarms.",
     f"{{man}} lying on his back on a spa bed, a white towel over his torso, one bare arm stretched out. {THER} rub a grainy cream scrub along the arm from wrist to shoulder."),
    ("full-legs-polish", "Full Legs Polish", "Full Legs Polish", "D-Tan · Polish · Wrap · Therapy", "De-tan, polish, wrap and massage for the full legs.",
     f"{{man}} lying on his back on a spa bed wearing dark shorts, a white towel over his torso. {THER} rub a grainy cream scrub along one whole leg from thigh to ankle. View from the foot of the bed."),
    ("half-legs-polish", "Half Legs Polish", "Half Legs Polish", "D-Tan · Polish · Wrap · Therapy", "De-tan, polish, wrap and massage for the lower legs.",
     f"Close view of the lower legs of {{man}} lying on a spa bed. {THER} rub a grainy cream scrub over one calf below the knee."),
    ("body-polish", "Body Polish", "Body Polish", "Full-Body Exfoliation", "A full-body scrub that leaves skin smooth and soft.",
     f"{PRONE}, legs bare. {THER} rub a grainy golden sugar scrub over his shoulders; scrub is visible across his whole back. Wide view along the length of his body."),
    ("body-wrap", "Body Wrap", "Body Wrap", "Nourishing Wrap", "A nourishing product sealed in with a warm wrap.",
     f"{{man}} lying on his back on a spa bed, eyes closed, his body from shoulders to ankles wrapped snugly in a silver thermal foil blanket with a white towel over it. A therapist tucks the wrap at his shoulder."),
    ("body-d-tan", "Body D-Tan", "Body D-Tan", "Full-Body De-Tan", "A full-body treatment that lifts surface tan.",
     f"{PRONE}. His back and arms are coated in {PACK}; {THER.lower()} brush the pack down one arm with a wide flat brush."),
    ("d-tan-polish-wrap-therapy", "D-Tan + Polish + Wrap + Therapy", "D-Tan + Polish + Wrap + Therapy", "Complete Body Package", "The complete body package: de-tan, polish, wrap and massage.",
     f"{PRONE}. {THER} massage his shoulders. On a wooden trolley beside the bed stand four items in a row: a bowl of off-white pack with a brush, a bowl of grainy scrub, a folded silver foil wrap and a bottle of massage oil."),
    ("polish-wrap-therapy", "Polish + Wrap + Therapy", "Polish + Wrap + Therapy", "Body Package", "A three-step body package: polish, wrap and massage.",
     f"{PRONE}. {THER} massage his lower back. On a wooden trolley beside the bed stand three items in a row: a bowl of grainy scrub, a folded silver foil wrap and a bottle of massage oil."),
    ("back-facial", "Back Facial", "Back Facial", "Cleanse · Exfoliate · Mask", "Facial-style care for the skin of the back.",
     f"{PRONE}. His upper back is covered with a smooth grey clay mask; {THER.lower()} spread it over one shoulder blade with a flat brush."),
    ("steam-bath", "Steam Bath", "Steam Bath", "Body Relaxation", "A warm steam session to relax and refresh.",
     "{man} sitting on a tiled bench inside a small steam room, a white towel wrapped around his waist and another over his shoulders, eyes closed, light beads of sweat on his skin, soft white steam drifting in the warm light."),
]:
    add(slug, svc, None, title, sub, text, scene)

# ---------------------------------------------------------------- REFLEXOLOGY
for label, slug, text, scene in [
    ("Neck & Shoulder", "neck-shoulder", "Pressure massage for a tight neck and shoulders.",
     "{man} seated on a low stool in a spa room wearing a loose plain dark t-shirt, head slightly bowed, eyes closed. A therapist standing behind him presses both thumbs into the muscles at the base of his neck, fingers resting on his shoulders."),
    ("Hand", "hand", "Pressure-point massage for tired hands.",
     "Close view of the open palm of {man} supported on a white towel. A therapist presses her thumb firmly into the centre of his palm while her other hand holds his fingers."),
    ("Feet", "feet", "Classic foot reflexology on pressure points of the sole.",
     "Close view of the sole of one bare foot of {man}, who reclines in a cushioned reflexology chair with the foot on a towelled footrest. A therapist presses both thumbs into the arch of the foot."),
]:
    add(f"reflexology--{slug}", "Reflexology", label, f"{label} Reflexology", "Reflexology", text, scene)

# ---------------------------------------------------------------- MAKEUP
GROOM = "a South Indian groom in his late twenties with a neatly trimmed beard and freshly styled hair, wearing an ivory embroidered sherwani"
add("kryolan-makeup", "Kryolan Makeup", None, "Kryolan Makeup", "Groom · Makeup, Shave & Hair Style",
    "Groom package with Kryolan makeup, a shave and a hair style.",
    f"{GROOM}, seated at a makeup station with a mirror ringed by warm bulbs, a protective tissue tucked at his collar. A makeup artist blends foundation on his cheek with a soft foundation brush. Three-quarter view.")
add("mac-makeup", "MAC Makeup", None, "MAC Makeup", "Groom · Makeup, Shave & Hair Style",
    "Premium groom package with MAC makeup, a shave and a hair style.",
    f"{GROOM} and a maroon wedding turban, seated at a makeup station with a mirror ringed by warm bulbs. A makeup artist sets his face with a large fluffy powder brush on his forehead. Front three-quarter view.")
add("light-makeup-hd", "Light Makeup (HD Makeup)", None, "Light Makeup", "HD Makeup",
    "A soft, natural HD makeup look for parties and dinners.",
    "{man} wearing a plain pastel kurta, seated at a makeup station with a lit mirror. A makeup artist dabs a little concealer under his eye with a small sponge; his skin looks natural and even.")
add("hd-light-makeup", "HD Light Makeup", None, "HD Light Makeup", "HD Makeup",
    "A refined HD finish for receptions and events.",
    "{man} wearing a dark blazer over a white shirt, seated at a makeup station with a lit mirror. A makeup artist blends HD foundation along his jawline with a flat brush; an open palette lies on the counter.")
add("bright-makeup--medium", "Bright Makeup", "Medium", "Bright Makeup", "HD Makeup · Medium",
    "A fuller, more defined HD look for big celebrations.",
    "{man} wearing a deep green embroidered kurta, seated at a makeup station with a lit mirror. A makeup artist defines his eyebrow with a small angled brush; his skin has a polished, camera-ready finish.")
add("bright-makeup--long", "Bright Makeup", "Long", "Bright Makeup", "HD Makeup · Long",
    "The most detailed HD look, for shoots and receptions.",
    "{man} wearing a black bandhgala jacket, seated at a makeup station with a lit mirror while a photographer's softbox light glows behind. A makeup artist adds a final touch of highlighter on his cheekbone with a fan brush.")
add("family-friends-makeup", "Family & Friends Makeup", None, "Family & Friends Makeup", "Occasion Makeup",
    "Professional makeup for wedding guests and family.",
    "A South Indian man in his early forties wearing a cream silk kurta, seated at a makeup station with a lit mirror, smiling slightly. A makeup artist pats translucent powder on his nose with a small puff. Other dressed-up family members are softly out of focus behind him.")

# ---------------------------------------------------------------- MEN'S GROOMING
add("moustache-color", "Moustache Color", None, "Moustache Color", "Men's Grooming",
    "Colour for the moustache to cover grey or match the hair.",
    f"Close view of the face of a South Indian man in his mid forties with a thick greying moustache and dark hair. {CHAIR} {CAPE} {GLOVES} brush dark colour cream onto the moustache with a very small tint brush.")
add("beard-coloring", "Beard Coloring", None, "Beard Coloring", "Men's Grooming",
    "Even, natural-looking colour for a greying beard.",
    f"Close three-quarter view of a South Indian man in his mid forties with a full salt-and-pepper beard. {CHAIR} {CAPE} {GLOVES} brush dark brown colour cream through the beard along his jaw with a small tint brush; half the beard is already coated.")
add("light-vu-shave", "Light V.U. Shave", None, "Light V.U. Shave", "Men's Grooming",
    "A gentle, light shave with warm lather.",
    f"{{man}} leaning back in a barber chair with his head on the headrest, eyes closed, a white towel around his neck. {THER} lather his cheeks and jaw with thick white shaving foam using a round shaving brush.")

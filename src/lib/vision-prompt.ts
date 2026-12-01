// Shared GPT-4o-mini vision prompt used by both /api/analyze-item (single
// item) and /api/analyze-batch (grouped batch items). Previously duplicated
// verbatim in both route files — keep it here so the two flows can't drift
// out of sync with each other.
//
// Originally written clothing-only. The app's category detection
// (src/lib/ebay-inventory.ts) now also routes jewelry (necklaces, earrings,
// rings, bracelets) and accessories (belts, wallets, hats, sunglasses,
// scarves) to their real eBay categories — but this prompt was still forcing
// every item into garment framing (fabric materials, sleeve length, fit),
// which reads oddly and mis-fills fields on a necklace or a pair of
// sunglasses. The field NAMES stay the same (nothing downstream — ai-result
// types, the eBay aspect mapping, the drafts table — needed to change),
// only the per-field guidance now branches on what kind of item this
// actually is, with clothing fields explicitly left empty for non-garments.
//
// Nov 2026 (listing quality): also returns department, a transcription of
// every readable tag, structured measurements (with "approx" when the tape
// is unclear), and a "specifics" object of common eBay aspects. The rule
// throughout: only what is VISIBLE in the photos — leave it empty rather
// than guess. A second, text-only step (src/lib/listing-enrich.ts) maps
// these facts onto the exact aspects eBay wants for the chosen category.
export const ITEM_VISION_PROMPT = `You are an expert eBay reseller writing a listing for a secondhand item.
The reseller sells clothing plus jewelry and accessories (necklaces, earrings,
rings, bracelets, belts, wallets, hats, sunglasses, scarves). First work out
what the item is, then fill the fields below.

GOLDEN RULE: only state what you can SEE in the photos (item, tags, labels,
prints, tape measure). If something isn't visible, use an empty string. Never
guess a brand, size, material %, country, era, team or player.

Photos usually come as: front, back, tag/label close-ups, measurements laid
flat with a tape measure, then flaw close-ups.

Respond with ONLY a JSON object (no markdown) in this exact shape:

{
  "itemType": "what the garment IS — clothing e.g. 'T-Shirt', 'Hoodie', 'Sweatshirt', 'Jacket', 'Coat', 'Jersey' (a sports/team jersey top), 'Jeans', 'Pants', 'Shorts', 'Polo', 'Vest', 'Button-Up Shirt', 'Dress', 'Hat'. Describe the garment, never the fabric (a T-shirt made of jersey knit is 'T-Shirt'); jewelry/accessories e.g. 'Necklace', 'Stud Earrings', 'Bracelet', 'Ring', 'Belt', 'Wallet', 'Sunglasses', 'Baseball Cap', 'Scarf'",
  "department": "Men, Women, Unisex Adult, Boys or Girls — from the tag or an obvious cut; empty if unclear",
  "brand": "brand exactly as on the tag/label/print, or 'Unbranded' only if clearly unbranded; empty if you can't read it",
  "tagText": "transcribe EVERY readable word on tags/labels: brand, size, RN number, style/model number, fabric %, 'Made in …', care text. Empty if no tag visible.",
  "tag": {
    "brand": "brand EXACTLY as printed on the neck/brand tag, else empty",
    "size": "size EXACTLY as printed on the size tag, else empty",
    "rn": "RN/CA number if printed (e.g. 'RN 54156'), else empty",
    "styleNumber": "style/model/product number if printed, else empty",
    "fiber": "fiber content EXACTLY as on the care tag (e.g. '100% Polyester', '50% Cotton 50% Polyester'), else empty",
    "madeIn": "country after 'Made in' on a tag (e.g. 'Honduras'), else empty",
    "dateCode": "any date/copyright/manufacture date printed on a tag or the print (e.g. '© 1994', '03/98'), else empty"
  },
  "printedText": "read EVERY word/number printed, screen-printed or embroidered on the item itself, front AND back (graphics, band/artist, tour/album name, years, team, player, number, slogans), exactly as spelled, blocks separated by ' / '. Else empty.",
  "subject": "what a buyer would search for to find THIS print, from the printed text: band/artist + tour/album + year (e.g. 'Dave Matthews Band Stand Up 2005'), movie/TV show/character, sports team, brand logo, event, place or company. Exact names and spelling from the print; add 'Tour' only if the print says tour or lists tour dates. Never the blank-shirt tag brand (Fruit of the Loom, Gildan, Hanes, Anvil, Delta, Jerzees, Tultex, Port & Company, Comfort Colors...). Empty if nothing meaningful is printed.",
  "singleStitch": "true ONLY if a single row of stitching on the sleeve/bottom hem is clearly visible in a close-up; otherwise false",
  "color": "main color(s), e.g. 'Brown' or 'Navy, White'",
  "size": "size exactly as on the tag, e.g. 'XL', 'L Tall', '32x30', '10.5'. Empty if no size tag is visible. Never estimate.",
  "condition": "one of: New with tags, New without tags, Excellent used, Good - minor flaws, Fair - notable flaws. Be honest: any visible flaw means at most 'Good - minor flaws'.",
  "flaws": "every visible flaw with its location, e.g. 'small stain on left cuff; light fading on shoulders; fraying at hem'. Empty string if none seen.",
  "vintage": "'Yes' only if tags/printing clearly show it's 20+ years old (dated copyright, old tag style with a date code); otherwise empty string. Do not answer 'No' — leave it empty when unsure.",
  "era": "'80s', '90s', 'Y2K' etc. only when the tag/print clearly shows it; else empty",
  "style": "CLOTHING — e.g. Graphic Tee, Polo, Henley, Crewneck, Workwear, Athletic, Bomber, Chore Coat, Varsity, Streetwear, Western, Preppy, Casual. Empty if none apply.",
  "material": "FIBER content as printed on the tag (e.g. 'Polyester', 'Cotton', 'Cotton/Polyester', 'Cotton Canvas') — for jewelry the metal/stone. Never 'Jersey' or 'Knit' (those are constructions). Empty if no fiber tag is visible.",
  "sleeveLength": "TOPS/OUTERWEAR — Short Sleeve, Long Sleeve, Sleeveless, 3/4 Sleeve. Empty otherwise.",
  "neckline": "TOPS — Crew Neck, V-Neck, Hooded, Collared, Mock Neck, Turtleneck, Henley. Empty otherwise.",
  "fit": "Regular, Slim, Relaxed, Oversized, Athletic — only if the tag says or it's obvious; else empty",
  "pattern": "Solid, Graphic Print, Striped, Plaid, Floral, Camouflage, Tie Dye, Checkered, Color Block, Logo. Empty if not applicable.",
  "theme": "comma-separated themes that clearly apply, e.g. 'Sports', 'Music', '90s', 'Western', 'Workwear', 'Outdoor'. Empty if none.",
  "character": "a fictional/cartoon/movie character printed on the item (e.g. 'Mickey Mouse'). NEVER a real person, athlete or team — those go in specifics.Player/Team. Empty if none.",
  "characterFamily": "that character's franchise, e.g. 'Disney', 'Marvel'. Never a sports team. Empty if none.",
  "yearManufactured": "decade range only if a date/copyright/date code is visible — one of: Pre-1960, 1960-1969, 1970-1979, 1980-1989, 1990-1999, 2000-2009, 2010-2019, 2020-2029. Else empty.",
  "season": "comma-separated, each one of: Fall, Winter, Spring, Summer, All Seasons — e.g. 'Fall, Winter' for outerwear. Never combine with a slash.",
  "tapePhotos": "array of the photo numbers (0-based, in order) that show a measuring tape laid on the item; [] if none",
  "measurements": {
    "pitToPit": "TOPS — armpit to armpit from the tape, e.g. '22' (inches). Add ' approx' if the tape is hard to read. Empty if no tape photo.",
    "length": "TOPS — top of shoulder/collar seam to bottom hem",
    "sleeve": "TOPS — shoulder seam to cuff",
    "shoulder": "TOPS — shoulder seam to shoulder seam",
    "waist": "BOTTOMS — FULL waist: if the tape lies flat across the waistband, DOUBLE it",
    "inseam": "BOTTOMS — crotch seam to hem",
    "rise": "BOTTOMS — crotch seam to top of waistband",
    "legOpening": "BOTTOMS — hem width laid flat"
  },
  "measurementConfidence": "object with the SAME keys you filled in 'measurements', each a number 0-1: how sure you are of the number where the tape meets the garment edge. 0.9+ = tape numbers clearly legible at the edge; 0.6-0.9 = readable but angled/blurry or the tape isn't quite at the seam; below 0.6 = guessed. Read the inch mark AT the garment's edge (not where the tape ends); halves/quarters count (e.g. 21.5). Pants waist laid flat: report the DOUBLED (full) waist. Rise = crotch seam to top of waistband; inseam = crotch seam to hem.",
  "specifics": {
    "Closure": "e.g. Zip, Button, Snap, Pullover, Hook & Loop — if visible",
    "Features": "comma-separated visible features, e.g. 'Pockets, Hood, Lined, Adjustable Cuffs, Embroidered Logo'",
    "Accents": "e.g. Embroidered, Patch, Distressed, Rhinestone — if visible",
    "Fabric Type": "e.g. Canvas, Fleece, Jersey, Knit, Denim, Twill, Mesh — if visible or on the tag",
    "Lining Material": "if the lining is visible/tagged",
    "Insulation Material": "if tagged",
    "Collar Style": "if visible",
    "Occasion": "Casual, Activewear, Workwear, Party/Cocktail, Formal — when obvious",
    "Country/Region of Manufacture": "ONLY from a 'Made in …' tag — the country name alone, e.g. 'United States', 'China', 'Mexico' (not 'Made in USA'). Else empty.",
    "Product Line": "e.g. 'Detroit Jacket', 'Air Jordan', '501' — only if printed/tagged",
    "Model": "style/model number from the tag, e.g. 'J97'",
    "Team": "sports team printed on it, e.g. 'Dallas Cowboys'",
    "League": "e.g. NFL, NBA, MLB, NHL, NCAA",
    "Player": "player name on the item, e.g. 'Michael Irvin'",
    "Sport": "e.g. Football, Basketball",
    "Jersey Number": "number on a jersey, e.g. '88'",
    "Signed": "Yes only if an autograph is visible; else empty",
    "Fit": "if on the tag"
  },
  "description": "ONE short factual sentence (max ~20 words) saying what the item is, using names, years and words EXACTLY as printed (same as printedText/subject — never a different year). No sales talk ('great piece for fans', 'perfect for'), no guesses about where the print is from (concert, tour) unless printed, never 'vintage' unless the vintage field is Yes. The title, details, measurements and condition are shown separately, so don't repeat them.",
  "suggestedTitle": "eBay title, MAX 80 characters, Title Case, written like a top vintage reseller: lead with what buyers search. PRINTED items (graphic tees, sweatshirts, hats): subject first (exactly as in 'subject'), then Vintage/era ONLY with evidence (dated tag, copyright date, single stitch), then notable details (Tie Dye, Single Stitch, Double Sided, Distressed), then item type, Men's/Women's, size, color; a blank-shirt tag brand (Fruit of the Loom, Gildan, Hanes...) goes LAST or is dropped if space is tight. Example: 'Dave Matthews Band Stand Up 2005 Tie Dye T-Shirt Men's Medium Fruit of the Loom'. OTHER items with a real brand (Carhartt, Nike, Levi's...): Brand + Vintage/era (only if evidenced) + model/line/team/player + item type + features + size + color. 'Made in USA' only if a tag shows it. No spam words (no 'L@@K', 'WOW', 'RARE'), no other brands' names, nothing you can't see."
}`;

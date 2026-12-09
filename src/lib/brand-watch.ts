// Brand names for two eBay-rule checks (Dec 2026 plan items 15 and 16).
//
// KNOWN_BRANDS: names a reseller might drop into a listing to borrow search
// traffic ("Chanel style", "like Supreme"). A comparison with one of these
// blocks listing; any other capitalised word only warns, so ordinary words
// ("Fits like", "Western style") never stop a listing.
//
// HIGH_RISK: luxury and streetwear brands that are often faked and whose
// owners report listings to eBay's VeRO program. Listing waits until the
// seller ticks "I checked it's genuine".
// BOOTLEG_WATCH: band/artist merch that is often bootlegged: a warning only.
// Policy: https://www.ebay.com/help/policies/listing-policies/selling-policies/intellectual-property-vero-program?id=4349

const HIGH_RISK = [
  // Luxury and designer
  "Chanel", "Louis Vuitton", "Gucci", "Prada", "Hermes", "Hermès", "Dior", "Christian Dior", "Fendi", "Versace", "Balenciaga",
  "Burberry", "Givenchy", "Saint Laurent", "Yves Saint Laurent", "YSL", "Celine", "Céline", "Bottega Veneta", "Valentino", "Moncler",
  "Canada Goose", "Off-White", "Off White", "Bape", "A Bathing Ape", "Supreme", "Palace", "Stussy", "Stüssy", "Chrome Hearts",
  "Rolex", "Cartier", "Tiffany", "Tiffany & Co", "Coach", "MCM", "Goyard", "Loewe", "Miu Miu",
  "Dolce & Gabbana", "Dolce Gabbana", "Armani", "Giorgio Armani", "Moschino", "Vivienne Westwood", "Jean Paul Gaultier",
  "Jordan", "Air Jordan", "Yeezy",
  "Fear of God", "Gallery Dept", "Rhude", "Amiri", "Kith", "Vlone", "Sp5der", "Corteiz", "Trapstar",
];

// Band and music merch that is heavily bootlegged: a reminder to check the
// tag and print, not a stop (vintage band tees are a big part of the store).
const BOOTLEG_WATCH = [
  "Metallica", "Nirvana", "Grateful Dead", "Rolling Stones", "The Rolling Stones", "Led Zeppelin", "Pink Floyd", "AC/DC", "ACDC",
  "Iron Maiden", "Guns N Roses", "Guns N' Roses", "Tupac", "2Pac", "Biggie", "Notorious B.I.G.", "Wu-Tang", "Wu Tang",
  "Travis Scott", "Kanye West", "Harry Styles", "Taylor Swift", "Michael Jackson", "Bob Marley", "The Beatles", "Beatles",
  "Slayer", "Megadeth", "Black Sabbath", "Ozzy", "Kiss", "Pearl Jam", "Red Hot Chili Peppers", "Tool", "Rage Against the Machine",
];

const OTHER_KNOWN = [
  "Nike", "Adidas", "Ralph Lauren", "Polo Ralph Lauren", "Lacoste", "Tommy Hilfiger", "Michael Kors", "Kate Spade",
  "Harley Davidson", "Harley-Davidson",
  "Levi's", "Levis", "Wrangler", "Lee", "Carhartt", "Dickies", "Patagonia", "The North Face", "North Face", "Columbia", "Arc'teryx",
  "Arcteryx", "Filson", "Pendleton", "L.L. Bean", "LL Bean", "Eddie Bauer", "Woolrich", "Barbour", "Schott", "Alpha Industries",
  "Champion", "Russell", "Starter", "Fila", "Puma", "Reebok", "New Balance", "Asics", "Converse", "Vans", "Under Armour",
  "Hanes", "Fruit of the Loom", "Gildan", "Jerzees", "Lands End", "Land's End", "J.Crew", "J Crew", "Gap", "Old Navy",
  "Banana Republic", "Abercrombie", "Abercrombie & Fitch", "Hollister", "American Eagle", "Guess", "Calvin Klein", "Nautica",
  "Gant", "Brooks Brothers", "Pierre Cardin", "Members Only", "Diesel", "True Religion", "Rock Revival", "Miss Me", "Ed Hardy",
  "Von Dutch", "Affliction", "Christian Audigier", "Rocawear", "Sean John", "FUBU", "Karl Kani", "Cross Colours", "Mecca",
  "Ecko", "Avirex", "Pelle Pelle", "Girbaud", "Marithe Francois Girbaud", "Iceberg", "Coogi", "Tommy Bahama", "Reyn Spooner",
  "Hilo Hattie", "Sun Surf", "Aloha Republic", "Free People", "Anthropologie", "Urban Outfitters", "Zara", "H&M", "Uniqlo",
  "Lululemon", "Athleta", "Doc Martens", "Dr. Martens", "Dr Martens", "Timberland", "Red Wing", "Frye", "Birkenstock", "UGG",
  "Ugg", "Oakley", "Ray-Ban", "Ray Ban", "Lucky Brand", "Express", "Hugo Boss", "Boss", "Paul Smith", "Ted Baker", "Stone Island",
  "CP Company", "C.P. Company", "Kenzo", "Issey Miyake", "Comme des Garcons", "Comme des Garçons", "Yohji Yamamoto", "Kapital",
  "Evisu", "Visvim", "Neighborhood", "Wtaps", "Undercover", "Number Nine", "Hysteric Glamour", "Acne Studios", "APC", "A.P.C.",
  "Our Legacy", "Carhartt WIP", "Nudie", "Naked & Famous", "Rag & Bone", "Theory", "Vince", "Everlane", "Madewell", "Aritzia",
  "Reformation", "Princess Polly", "Shein", "Fashion Nova", "Forever 21", "Ann Taylor", "Talbots", "Chico's", "St. John",
  "Escada", "Max Mara", "Liz Claiborne", "Jones New York", "Pendleton Woolen Mills", "Woolrich Woolen Mills",
];

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");

const HIGH_RISK_SET = new Set(HIGH_RISK.map(norm));
const BOOTLEG_SET = new Set(BOOTLEG_WATCH.map(norm));
const KNOWN_SET = new Set([...HIGH_RISK, ...OTHER_KNOWN].map(norm));
// "Coach", "Boss", "Tool", "Kiss", "Lee", "Express", "Theory", "Champion", "Gap" are also
// ordinary words; as single words they only count when the brand field names them.
const AMBIGUOUS = new Set(["coach", "boss", "tool", "kiss", "lee", "express", "theory", "champion", "gap", "essentials", "palace", "starter", "russell", "guess", "vince", "mecca", "neighborhood", "undercover", "biggie", "ozzy", "jordan", "frye", "boss"].map(norm));

/** A name on the known-brand list (whole name, any case/punctuation). */
export function isKnownBrand(name: string | null | undefined): boolean {
  const n = norm(name ?? "");
  return !!n && KNOWN_SET.has(n) && !AMBIGUOUS.has(n);
}

function findIn(list: string[], set: Set<string>, names: Array<string | null | undefined>): string | null {
  for (const raw of names) {
    const n = norm(raw ?? "");
    if (!n) continue;
    if (set.has(n) && !(AMBIGUOUS.has(n) && names.indexOf(raw) > 0)) return list.find((b) => norm(b) === n) ?? raw!;
    // "Vintage Chanel", "Harley Davidson Motorcycles": a name inside a longer brand/subject.
    for (const b of list) {
      const nb = norm(b);
      if (nb.length >= 5 && !AMBIGUOUS.has(nb) && n.includes(nb)) return b;
    }
  }
  return null;
}

/**
 * The item's brand is often faked (luxury/streetwear). The first name passed
 * should be the Brand field; ambiguous words ("Coach") only count there.
 */
export function highRiskBrand(...names: Array<string | null | undefined>): string | null {
  return findIn(HIGH_RISK, HIGH_RISK_SET, names);
}

/** Band/artist merch that is often bootlegged (brand, subject or title). */
export function bootlegWatch(...names: Array<string | null | undefined>): string | null {
  return findIn(BOOTLEG_WATCH, BOOTLEG_SET, names);
}

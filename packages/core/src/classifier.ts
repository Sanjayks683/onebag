import type { CategoryId, ItemAttributes, PlatformKind } from './schema.ts';

export interface SiteSignals {
  origin: string;
  pathname: string;
  title: string;
  textSample: string;
  /** Names of things in the store's bag, when known. */
  productNames?: string;
  hasProductSchema: boolean;
  hasOpenGraphProduct: boolean;
  hasCartAffordance: boolean;
  hasCurrencySymbol: boolean;
  platformHints: {
    shopify?: boolean;
    woocommerce?: boolean;
    bigcommerce?: boolean;
    magento?: boolean;
    sfcc?: boolean;
  };
}

export interface SiteClassification {
  score: number;
  platform: PlatformKind;
  tier: 'auto-arm' | 'click-watch' | 'silent';
  reasons: string[];
}

const LIFESTYLE_KEYWORDS_RE =
  /\b(apparel|clothing|fashion|dress|shirt|t-shirt|tee|hoodie|sweater|jacket|blazer|coat|jeans|trouser|pants|skirt|kurta|kurti|saree|lehenga|co-?ord|ethnic|streetwear|sneakers?|shoes?|boots?|heels?|loafers?|sandals?|footwear|skincare|skin\s*care|serum|cleanser|moisturi[sz]er|sunscreen|spf|retinol|toner|essence|makeup|lipstick|lip\s*(?:oil|gloss|balm|tint)|foundation|concealer|mascara|blush|kajal|eyeliner|beauty|cosmetics|haircare|shampoo|conditioner|fragrance|perfume|eau\s+de\s+parfum|edp|cologne|watch|sunglasses|handbag|tote\s*bag|backpack|belt|jewelry|jewellery|earrings?|necklace|ring|bracelet|jhumka|home\s+decor|candles?)\b/i;

const NEGATIVE_SITE_RE =
  /\b(food\s*delivery|order\s*pizza|restaurant\s*menu|groceries|vegetables|flights?\s+booking|hotel\s+reservation|movie\s+tickets?|concert\s+tickets?|saas\s+pricing|enterprise\s+plan|cloud\s+billing|api\s+credits?|github|stackoverflow|youtube|reddit)\b/i;

/**
 * Stage A: Purely local 0–100 classifier deciding whether a visited domain is a lifestyle store.
 */
export function scoreLifestyleStore(signals: SiteSignals): SiteClassification {
  let score = 0;
  const reasons: string[] = [];
  let platform: PlatformKind = 'custom';

  if (signals.platformHints.shopify) {
    platform = 'shopify';
    score += 45;
    reasons.push('Shopify platform detected');
  } else if (signals.platformHints.woocommerce) {
    platform = 'woocommerce';
    score += 45;
    reasons.push('WooCommerce platform detected');
  } else if (signals.platformHints.bigcommerce) {
    platform = 'bigcommerce';
    score += 45;
    reasons.push('BigCommerce platform detected');
  } else if (signals.platformHints.magento) {
    platform = 'magento';
    score += 45;
    reasons.push('Magento / Adobe Commerce detected');
  } else if (signals.platformHints.sfcc) {
    platform = 'sfcc';
    score += 45;
    reasons.push('Salesforce Commerce Cloud detected');
  }

  if (signals.hasProductSchema || signals.hasOpenGraphProduct) {
    score += 40;
    reasons.push('Product structured schema present');
  }

  if (signals.hasCartAffordance && signals.hasCurrencySymbol) {
    score += 25;
    reasons.push('Cart affordance + currency price found');
  } else if (signals.hasCartAffordance) {
    score += 10;
  }

  const combined = `${signals.origin} ${signals.pathname} ${signals.title} ${signals.textSample.slice(0, 1500)}`;
  // Any product OneBag can sort into a category counts too: "joggers", "sweatshirt", "kurta set"
  const names = `${signals.title} ${signals.pathname.replace(/[-_/]+/g, ' ')} ${signals.productNames ?? ''}`;
  if (LIFESTYLE_KEYWORDS_RE.test(combined) || CATEGORY_RULES.some(({ re }) => re.test(names))) {
    score += 30;
    reasons.push('Lifestyle vocabulary matched');
  }

  if (NEGATIVE_SITE_RE.test(`${signals.origin} ${signals.title}`)) {
    score -= 40;
    reasons.push('Non-lifestyle penalty applied');
  }

  const clamped = Math.max(0, Math.min(100, score));
  return {
    score: clamped,
    platform,
    tier: clamped >= 55 ? 'auto-arm' : clamped >= 30 ? 'click-watch' : 'silent',
    reasons,
  };
}

const CATEGORY_RULES: Array<{ category: CategoryId; re: RegExp }> = [
  {
    category: 'footwear',
    re: /\b(sneakers?|running\s+shoes?|shoes?|boots?(?![\s-]*(?:cut|leg|flare))|loafers?|heels?|sandals?|slides|slide\s+sandals?|mules?|flats|slingbacks?|oxford\s+(?:shoes?|brogues?|flats?|boots?)|derby\s+shoes?|brogues?|trainers?|juttis?|slippers?|chappals?|kolhapuris?|mojris?|clogs?|espadrilles?|wedges?|stilettos?|pumps|flip[- ]?flops?|air\s+jordan|jordan\s+\d+|air\s+max|air\s+force|dunks?|yeezy|chuck\s+taylor|all\s+star|tabi|samba|gazelle|stan\s+smith|superstar|ultraboost|old\s+skool|sk8[- ]?hi|slip[- ]?ons?|footwear)\b/i,
  },
  {
    category: 'makeup',
    // Keep bare "blush" out of this early pass so color-named garments ("Blush Pink Dress") match clothes first
    re: /\b(lipstick|lip\s+(?:butter|oil|gloss|balm|liner|tint|cheek|scrub|mask|plumper|stain|crayon|kit)|foundation|concealer|mascara|(?:liquid|cream|powder|cheek|soft\s*pinch|baked|stick|mineral|tinted|velvet|matte|dewy|glow)\s+blush|blusher|bronzer|highlighter|primer|eyeshadow|eye\s*shadow|kajal|eyeliner|brow\s*gel|setting\s*(?:spray|powder)|compact\s*powder|cushion\s*foundation|nail\s*(?:polish|paint|lacquer|enamel|colou?r)|rouge|makeup|cosmetics)\b/i,
  },
  {
    category: 'haircare',
    re: /\b(shampoo|conditioner|hair\s+(?:[a-z-]+\s+){0,2}(?:mask|oil|serum|spray|gel|mist|butter|cream|wax|brush|dryer|colou?r|tonic|cleanser|treatment)|hair\s*(?:mask|oil|serum|spray|gel|mist|butter|cream|wax|brush|dryer|colou?r)|leave-in|scalp|bond\s*repair|dry\s*shampoo|haircare)\b/i,
  },
  {
    category: 'skincare',
    re: /\b(serum|cleanser|face\s*wash|moisturi[sz]er|sunscreen|spf\s*\d+|retinol|retinal|niacinamide|hyaluronic|salicylic|glycolic|lactic|mandelic|azelaic|kojic|arbutin|tranexamic|panthenol|benzoyl|centella|cica|snail\s*mucin|toner|essence|eye\s*cream|face\s*cream|day\s*cream|night\s*cream|gel\s*cream|barrier\s*cream|repair\s*cream|sleeping\s*mask|clay\s*mask|sheet\s*mask|face\s*mask|face\s*mist|blackhead|whitehead|blemish|acne|pore|melting\s*water|exfoliant|peptide|ceramide|micellar|balm\s+cleanser|(?:body|hand|foot)\s*(?:lotion|butter|cream|wash|scrub|oil|milk|balm)|lotion|shower\s*gel|deodorant|skin\s*care|skincare)\b/i,
  },
  {
    category: 'home',
    re: /\b(candles?|diffuser|incense|room\s*spray|throw\s*blanket|blanket|quilt|pillow(?:case)?|cushion\s*cover|bed\s*sheets?|flat\s*sheet|towels?|curtains?|rugs?|tumblers?|water\s*bottle|flask|mugs?|planters?|lamps?|cushions?|coasters?|bedspread|duvet|linen\s*set|ceramic\s*mug|vase|home\s*decor)\b/i,
  },
  {
    category: 'fragrance',
    re: /\b(eau\s+de\s+parfum|eau\s+de\s+toilette|\bedp\b|\bedt\b|perfume|cologne|body\s*mist|fragrance|attar|oud|scent)\b/i,
  },
  {
    category: 'accessories',
    re: /\b(sunglasses|watch|belt|handbag|crossbody|tote(?:\s*bag)?|shoulder\s*bag|sport\s*bag|backpack|wallet|card\s*holder|scarf|stole|gloves?|ties?|bow\s*tie|pocket\s*square|cufflinks?|umbrella|key\s*(?:chain|ring)|keyring|keychain|phone\s*case|eyewear|eyeglasses|goggles|cap(?![\s-]*sleeves?)|beanie|hat|hair\s*claw|scrunchie|duffel|luggage|suitcase|bag)\b/i,
  },
  {
    category: 'jewelry',
    re: /\b(earrings?|jhumkas?|necklace|pendant|bracelet|bangle|ring(?!\s*[- ]?(?:light|binder|spun))|anklet|choker|chain(?!\s*(?:strap|bag|handle))|studs?|hoops?|jewelry|jewellery)\b/i,
  },
  {
    category: 'clothes',
    re: /\b(hoodie|sweatshirt|t-shirt|tshirt|tee|shirt|overshirt|shacket|polo|sweater|cardigan|knit|pullover|top|blouse|camisole|tank|jacket|coat|trench|blazer|bomber|puffer|windbreaker|windcheater|vest|jeans|denim|trousers?|pants?|chinos?|joggers?|track\s*pants?|tracksuit|cargo|shorts?|skirt|skort|dress|jumpsuit|romper|bodysuit|co-?ord|kurta|kurti|saree|lehenga|anarkali|salwar|palazzos?|sharara|socks?|bras?|bralettes?|briefs?|boxers?|panty|panties|underwear|lingerie|swimsuit|swimwear|bikini|pyjamas?|pajamas?|nightwear|night(?:gown|dress)|loungewear|robe|suits?|waistcoat|gilet|jersey|thermals?|tights|stockings|jeggings?|tunic|kimono|ghagra|dhoti|nehru\s*jacket|sherwani|bandhgala|dupatta|kaftan|shrug|poncho|henley|flannel|activewear|leggings|sports\s*bra|clothing|apparel)\b/i,
  },
  {
    // Bare "blush" fallback when no garment/shoe/accessory/home noun claimed it as a color
    category: 'makeup',
    re: /\bblush\b/i,
  },
];

const COLOR_RE =
  /\b(washed\s+black|matte\s+black|off[- ]?white|ivory|cream|beige|ecru|taupe|camel|brown|chocolate|espresso|black|onyx|white|charcoal|grey|gray|navy|cobalt|blue|indigo|denim|sage|olive|forest|green|burgundy|wine|oxblood|maroon|red|crimson|rust|terracotta|pink|rose|mauve|coral|blush|lavender|lilac|purple|yellow|mustard|gold|silver|nude|berry)\b/i;

const ITEM_TYPE_RE =
  /\b(hoodie|sweatshirt|t-shirt|tee|shirt|sweater|cardigan|jacket|coat|trench|blazer|jeans|trousers|pants|chinos?|joggers?|leggings|shorts|skirt|dress|saree|kurta|kurti|sneakers|boots|loafers|heels|sandals|serum|cleanser|face\s*wash|moisturi[sz]er|sunscreen|toner|lipstick|lip\s+oil|lip\s+gloss|blush|foundation|concealer|mascara|perfume|tote\s+bag|tote|backpack|wallet|handbag|sunglasses|earrings|necklace|watch)\b/i;

const SUBCATEGORY_PATTERNS: Array<{ sub: string; re: RegExp; step?: ItemAttributes['routineStep'] }> = [
  { sub: 'Cleanser', re: /\b(cleanser|face\s*wash|micellar|cleansing\s*balm)\b/i, step: 'cleanser' },
  { sub: 'Exfoliant', re: /\b(aha|bha|glycolic|salicylic|lactic|peel|exfoli)/i, step: 'exfoliant' },
  { sub: 'Sunscreen', re: /\b(sunscreen|spf\s*\d+|sun\s*fluid|uv\s*defender)\b/i, step: 'sunscreen' },
  { sub: 'Moisturizer', re: /\b(moisturi[sz]er|face\s*cream|barrier\s*cream|gel\s*cream)\b/i, step: 'moisturizer' },
  { sub: 'Serum', re: /\b(retinol|retinal|adapalene|vitamin\s*c|niacinamide|serum|ampoule|essence)\b/i, step: 'treatment' },
  { sub: 'Hydrator', re: /\b(hyaluronic|snail\s*mucin|hydrating\s*toner|mist)\b/i, step: 'hydrator' },
  { sub: 'Hoodie', re: /\bhoodie\b/i },
  { sub: 'T-Shirt', re: /\b(t-shirt|tshirt|tee)\b/i },
  { sub: 'Sneakers', re: /\bsneakers?\b/i },
  { sub: 'Lip Care', re: /\blip\s*(oil|gloss|balm|stick|tint)\b/i },
  { sub: 'Eau de Parfum', re: /\b(edp|eau\s+de\s+parfum|perfume)\b/i },
];

const FOOTWEAR_ONLY_HOST_RE =
  /(?:^|\.)(?:birkenstock|allbirds|thaely|wearcomet|gullylabs|neemans|seventen|solethreads|campusshoes|redtape|bata|metroshoes|mochishoes|crocs|veja-store|drmartens|converse|superkicks|vegnonveg|woodlandworldwide|flatheads|hoka|on\.com|newbalance|asics|skechers|clarks|timberland|salomon)\b/i;

export function categorizeProduct(input: {
  title: string;
  schemaCategory?: string | null;
  breadcrumbs?: string[];
  variantLabel?: string | null;
  productUrl?: string | null;
}): { category: CategoryId; subCategory: string | null; attributes: ItemAttributes } {
  const slugText = (input.productUrl ?? '')
    .replace(/^https?:\/\/[^/]+/i, '')
    .replace(/\?.*$/, '')
    .replace(/[-_/]+/g, ' ');
  const fallbackContext = [input.schemaCategory ?? '', ...(input.breadcrumbs ?? [])].join(' ');
  const hay = `${input.title} ${slugText} ${fallbackContext}`;

  const matchRule = (text: string): CategoryId | null => CATEGORY_RULES.find((rule) => rule.re.test(text))?.category ?? null;
  // "Wrap Dress with Belt" is a dress: read what comes before "with" first
  const matchCategory = (text: string): CategoryId | null => matchRule(text.replace(/\s+with\s.*$/i, '')) ?? matchRule(text);

  let hostMatch = false;
  try {
    if (input.productUrl) hostMatch = FOOTWEAR_ONLY_HOST_RE.test(new URL(input.productUrl).hostname);
  } catch {
    hostMatch = false;
  }

  // Prioritize title -> URL slug -> schemaCategory/breadcrumbs -> footwear-brand host fallback
  const category: CategoryId =
    matchCategory(input.title) ??
    matchCategory(slugText) ??
    matchCategory(fallbackContext) ??
    (hostMatch && !/gift[-_ ]?card|sock|lace|cleaner|bag|cap|tee|hoodie|shirt/i.test(input.title) ? 'footwear' : 'other');

  const isRoutineCategory = category === 'skincare' || category === 'makeup';
  let subCategory: string | null = null;
  let routineStep: ItemAttributes['routineStep'];
  for (const p of SUBCATEGORY_PATTERNS) {
    if (p.step && !isRoutineCategory) continue;
    if (p.re.test(input.title) || p.re.test(hay)) {
      subCategory = p.sub;
      routineStep = isRoutineCategory ? p.step : undefined;
      break;
    }
  }

  const colorMatch = `${input.variantLabel ?? ''} ${input.title}`.match(COLOR_RE);
  const typeMatch = input.title.match(ITEM_TYPE_RE);
  const rawItemType = typeMatch?.[1]?.toLowerCase().replace(/\s+/g, ' ');
  const itemType = rawItemType === 'moisturiser' ? 'moisturizer' : rawItemType;

  const attributes: ItemAttributes = {
    color: colorMatch?.[1]?.toLowerCase(),
    itemType,
    routineStep,
  };

  return { category, subCategory, attributes };
}

import type { LanguageSetting, SupportedLanguage } from '../schema.ts';

/**
 * Standalone, lightweight i18n dictionary strictly for MV3 content scripts (`content-bridge.ts` and `toast.ts`).
 * Intentionally does NOT import `hi.ts`, `es.ts`, `fr.ts`, or `i18n.ts` so bundlers can tree-shake the full
 * 450+ key dashboard dictionaries completely out of `content-bridge.js`.
 */
export const CONTENT_STRINGS: Record<Exclude<SupportedLanguage, 'en'>, Record<string, string>> = {
  hi: {
    "Undo": "वापस लें",
    "OK": "ठीक है",
    "Added · {title}": "जोड़ा गया · {title}",
    "{n} item in your bag here isn't in OneBag yet|{n} items in your bag here aren't in OneBag yet": "इस बैग की {n} चीज़ अभी OneBag में नहीं है|इस बैग की {n} चीज़ें अभी OneBag में नहीं हैं",
    "Add all": "सब जोड़ें",
    "Add it": "जोड़ें",
    "Add all {n}": "सभी {n} जोड़ें",
    "{amount} cheaper than when you added it": "जब जोड़ा था उससे {amount} सस्ता",
    "{amount} more than when you added it": "जब जोड़ा था उससे {amount} महँगा",
    "You usually take {size} here": "आप यहाँ अक्सर {size} लेते हैं",
    "Added {n} item from your {store} bag|Added {n} items from your {store} bag": "{store} के बैग से {n} चीज़ जोड़ी|{store} के बैग से {n} चीज़ें जोड़ीं",
    "Cleared {n} item from {store}|Cleared {n} items from {store}": "{store} से {n} चीज़ हटाई|{store} से {n} चीज़ें हटाईं",
    "Removed {n} item from OneBag|Removed {n} items from OneBag": "OneBag से {n} चीज़ हटाई|OneBag से {n} चीज़ें हटाईं",
    "Updated your {store} items": "{store} की चीज़ें अपडेट हुईं",
    "Updated {title} (qty → {n})": "{title} अपडेट हुआ (संख्या → {n})",
    "Removed {size} of {title}": "{title} का {size} हटाया",
    "Removed {title}": "{title} हटाया",
    "Marked {n} {store} item as bought|Marked {n} {store} items as bought": "{store} की {n} चीज़ खरीदी हुई मानी|{store} की {n} चीज़ें खरीदी हुई मानीं",
    "Open Bag": "बैग खोलें",
    "Close": "बंद करें",
    "Free shipping unlocked": "फ़्री शिपिंग मिल गई",
    "Add {amount} more for free shipping": "फ़्री शिपिंग के लिए {amount} और जोड़ें",
    "Promo code copied": "प्रोमो कोड कॉपी हो गया",
    "Copy code": "कोड कॉपी करें",
  },
  es: {
    "Undo": "Deshacer",
    "OK": "Entendido",
    "Added · {title}": "Añadido · {title}",
    "{n} item in your bag here isn't in OneBag yet|{n} items in your bag here aren't in OneBag yet": "{n} artículo de tu bolsa aquí aún no está en OneBag|{n} artículos de tu bolsa aquí aún no están en OneBag",
    "Add all": "Añadir todo",
    "Add it": "Añadirlo",
    "Add all {n}": "Añadir los {n}",
    "{amount} cheaper than when you added it": "{amount} más barato que cuando lo añadiste",
    "{amount} more than when you added it": "{amount} más caro que cuando lo añadiste",
    "You usually take {size} here": "Aquí sueles llevar la {size}",
    "Added {n} item from your {store} bag|Added {n} items from your {store} bag": "Se añadió {n} artículo de tu bolsa de {store}|Se añadieron {n} artículos de tu bolsa de {store}",
    "Cleared {n} item from {store}|Cleared {n} items from {store}": "Se quitó {n} artículo de {store}|Se quitaron {n} artículos de {store}",
    "Removed {n} item from OneBag|Removed {n} items from OneBag": "Se quitó {n} artículo de OneBag|Se quitaron {n} artículos de OneBag",
    "Updated your {store} items": "Artículos de {store} actualizados",
    "Updated {title} (qty → {n})": "{title} actualizado (cant. → {n})",
    "Removed {size} of {title}": "Se quitó {size} de {title}",
    "Removed {title}": "Se quitó {title}",
    "Marked {n} {store} item as bought|Marked {n} {store} items as bought": "{n} artículo de {store} marcado como comprado|{n} artículos de {store} marcados como comprados",
    "Open Bag": "Abrir bolsa",
    "Close": "Cerrar",
    "Free shipping unlocked": "Envío gratis desbloqueado",
    "Add {amount} more for free shipping": "Añade {amount} más para envío gratis",
    "Promo code copied": "Código promocional copiado",
    "Copy code": "Copiar código",
  },
  fr: {
    "Undo": "Annuler",
    "OK": "OK",
    "Added · {title}": "Ajouté · {title}",
    "{n} item in your bag here isn't in OneBag yet|{n} items in your bag here aren't in OneBag yet": "{n} article de votre panier ici n'est pas encore dans OneBag|{n} articles de votre panier ici ne sont pas encore dans OneBag",
    "Add all": "Tout ajouter",
    "Add it": "L'ajouter",
    "Add all {n}": "Ajouter les {n}",
    "{amount} cheaper than when you added it": "{amount} moins cher que lors de l'ajout",
    "{amount} more than when you added it": "{amount} plus cher que lors de l'ajout",
    "You usually take {size} here": "Vous prenez d'habitude du {size} ici",
    "Added {n} item from your {store} bag|Added {n} items from your {store} bag": "{n} article ajouté depuis votre panier {store}|{n} articles ajoutés depuis votre panier {store}",
    "Cleared {n} item from {store}|Cleared {n} items from {store}": "{n} article retiré de {store}|{n} articles retirés de {store}",
    "Removed {n} item from OneBag|Removed {n} items from OneBag": "{n} article retiré de OneBag|{n} articles retirés de OneBag",
    "Updated your {store} items": "Articles {store} mis à jour",
    "Updated {title} (qty → {n})": "{title} mis à jour (qté → {n})",
    "Removed {size} of {title}": "{size} de {title} retiré",
    "Removed {title}": "{title} retiré",
    "Marked {n} {store} item as bought|Marked {n} {store} items as bought": "{n} article {store} marqué comme acheté|{n} articles {store} marqués comme achetés",
    "Open Bag": "Ouvrir le panier",
    "Close": "Fermer",
    "Free shipping unlocked": "Livraison gratuite débloquée",
    "Add {amount} more for free shipping": "Ajoutez {amount} pour la livraison gratuite",
    "Promo code copied": "Code promo copié",
    "Copy code": "Copier le code",
  },
};

let activeContentLang: SupportedLanguage = 'en';

export function resolveContentLanguage(
  setting: LanguageSetting | undefined,
  browserLanguage = typeof navigator === 'undefined' ? 'en' : navigator.language,
): SupportedLanguage {
  if (setting === 'en' || setting === 'hi' || setting === 'es' || setting === 'fr') return setting;
  const match = /^(hi|es|fr)(?:$|[-_])/i.exec(browserLanguage || '');
  return match ? (match[1]!.toLowerCase() as SupportedLanguage) : 'en';
}

export function setContentLanguage(
  lang: LanguageSetting | undefined,
  browserLanguage = typeof navigator === 'undefined' ? 'en' : navigator.language,
): SupportedLanguage {
  activeContentLang = resolveContentLanguage(lang, browserLanguage);
  return activeContentLang;
}

export function tContent(key: string, vars: Record<string, string | number> = {}): string {
  const found = (activeContentLang !== 'en' && CONTENT_STRINGS[activeContentLang][key]) || key;
  const [one, many] = found.split('|');
  const chosen = many === undefined || vars.n === 1 ? one! : many;
  return chosen.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

// =============================================================
//  Doovlab — api/checkout.js
//  Fonction serverless Vercel : crée une page de paiement
//  Stripe Checkout sur-mesure à partir du panier du client.
//
//  La clé secrète Stripe N'EST PAS dans ce fichier.
//  Elle est lue depuis la variable d'environnement Vercel
//  STRIPE_SECRET_KEY (à configurer une seule fois dans Vercel).
// =============================================================

// --- Catalogue officiel : prix fixés ICI, côté serveur (en centimes) ---
//     Le navigateur n'envoie que l'identifiant + la quantité ;
//     les montants ne viennent jamais du client (sécurité).
const CATALOG = {
  classique:    { name: 'Médaillon Patte — Classique',    amount: 1400 }, // 14,00 €
  personnalise: { name: 'Médaillon Patte — Personnalisé', amount: 1800 }, // 18,00 €
  nfc:          { name: 'Médaillon Patte — NFC Connecté', amount: 2500 }, // 25,00 €
  etoile:       { name: 'Étoile Souvenir',                amount: 2900 }, // 29,00 € (collection Noël)
};

// --- Réglages livraison ---------------------------------------
const SHIPPING_FEE_CENTS      = 490;   // 4,90 € France sous le seuil  ← AJUSTE après avoir pesé un colis
const FREE_SHIPPING_THRESHOLD = 5000;  // 50,00 € : port offert au-dessus, FRANCE UNIQUEMENT
const EU_SHIPPING_CENTS       = 1499;  // 14,99 € vers l'UE (Colissimo zone A ≤ 500 g) — jamais offert
// Pays de l'Union européenne (hors France) livrés en zone UE
const EU_COUNTRIES = ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','DE','GR','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE'];

// --- BLACK FRIDAY 2026 : −50 % sur tous les médaillons ---------
//     Vendredi 27/11/2026 de 00h00 à 23h59, heure de Paris (= UTC+1 en novembre).
//     S'active et s'arrête tout seul. Le seuil de livraison offerte (50 €)
//     se calcule sur le montant payé, donc APRÈS la remise.
//     ⚠️ Mêmes dates et même pourcentage que dans promo.js (affichage du site).
const PROMO = {
  label:   'Black Friday −50 %',
  start:   Date.parse('2026-11-26T23:00:00Z'), // = vendredi 27/11 00h00 (Paris)
  end:     Date.parse('2026-11-27T23:00:00Z'), // = samedi 28/11 00h00 (Paris), exclu
  percent: 50,
};

function promoActive(body) {
  const now = Date.now();
  if (now >= PROMO.start && now < PROMO.end) return true;
  // Lien d'aperçu Vercel UNIQUEMENT (?bf=1 sur le site) : permet de tester avant le jour J.
  // Sur le vrai site, VERCEL_ENV vaut 'production' : cette porte est fermée.
  return process.env.VERCEL_ENV === 'preview' && !!(body && body.bfPreview === true);
}

// --- Ton domaine (sert aux pages de retour) -------------------
const SITE = 'https://doovlab.fr';

module.exports = async function handler(req, res) {
  // On n'accepte que les requêtes POST
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Méthode non autorisée' });
    return;
  }

  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    res.status(500).json({ error: "Clé Stripe absente : configure STRIPE_SECRET_KEY dans Vercel." });
    return;
  }

  try {
    // Récupère le panier envoyé par le site
    const body  = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const zone  = (body.zone === 'UE') ? 'UE' : 'FR';   // zone de livraison choisie sur le panier
    const items = Array.isArray(body.items) ? body.items : [];
    if (!items.length) {
      res.status(400).json({ error: 'Panier vide' });
      return;
    }

    const promo = promoActive(body);

    // Sur un lien d'aperçu Vercel, on revient sur l'aperçu (et pas sur le vrai site)
    const host = (req.headers && req.headers.host) || '';
    const base = (process.env.VERCEL_ENV === 'preview' && host) ? 'https://' + host : SITE;

    // Construit les paramètres pour Stripe
    const params = new URLSearchParams();
    params.append('mode', 'payment');
    params.append('locale', 'fr');
    params.append('success_url', base + '/merci.html?session_id={CHECKOUT_SESSION_ID}');
    params.append('cancel_url',  base + '/panier.html');
    if (promo) {
      // Page de paiement valable 1 h : une session ouverte à 23h59 ne garde pas le −50 % jusqu'au lendemain
      params.append('expires_at', String(Math.floor(Date.now() / 1000) + 3600));
      params.append('metadata[promo]', 'black-friday-2026');
    }
    // On collecte l'adresse de livraison (pays selon la zone choisie) et le téléphone
    if (zone === 'UE') {
      EU_COUNTRIES.forEach((c, i) => params.append('shipping_address_collection[allowed_countries][' + i + ']', c));
    } else {
      params.append('shipping_address_collection[allowed_countries][0]', 'FR');
    }
    params.append('phone_number_collection[enabled]', 'true');

    // Lignes du panier (prix recalculés côté serveur)
    let subtotal = 0;
    let n = 0;
    let totalUnits = 0;
    items.forEach((it) => {
      const prod = CATALOG[it && it.id];
      if (!prod) return; // identifiant inconnu → ignoré
      const qty = Math.max(1, Math.min(20, parseInt(it.qty, 10) || 1));
      // Prix unitaire : −50 % pendant le Black Friday (14 → 7 €, 18 → 9 €, 25 → 12,50 €)
      //  (l'Étoile Souvenir n'est pas concernée : seulement les médaillons, comme promo.js)
      const reduced = promo && it.id !== 'etoile';
      const amount = reduced ? Math.round(prod.amount * (100 - PROMO.percent) / 100) : prod.amount;
      subtotal += amount * qty;
      totalUnits += qty;

      // Détail des options (couleurs, nom du chien…) affiché sur le reçu
      const desc = (it.options || '').toString().slice(0, 250);

      params.append(`line_items[${n}][price_data][currency]`, 'eur');
      params.append(`line_items[${n}][price_data][product_data][name]`, prod.name + (reduced ? ' (' + PROMO.label + ')' : ''));
      if (desc) params.append(`line_items[${n}][price_data][product_data][description]`, desc);
      params.append(`line_items[${n}][price_data][unit_amount]`, String(amount));
      params.append(`line_items[${n}][quantity]`, String(qty));
      n++;
    });

    if (n === 0) {
      res.status(400).json({ error: 'Aucun article valide dans le panier' });
      return;
    }

    // Nombre de médaillons de la commande (pratique pour la préparation)
    params.append('metadata[units]', String(totalUnits));

    // Frais de port : UE = forfait 14,99 € (jamais offert) ; France = offert dès 50 €, sinon forfait 4,90 €
    const fee = (zone === 'UE')
      ? EU_SHIPPING_CENTS
      : (subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_FEE_CENTS);
    params.append('metadata[zone]', zone);
    params.append('shipping_options[0][shipping_rate_data][type]', 'fixed_amount');
    params.append('shipping_options[0][shipping_rate_data][fixed_amount][amount]', String(fee));
    params.append('shipping_options[0][shipping_rate_data][fixed_amount][currency]', 'eur');
    params.append('shipping_options[0][shipping_rate_data][display_name]', fee === 0 ? 'Livraison offerte' : (zone === 'UE' ? 'Livraison Union européenne' : 'Livraison'));

    // Appel à l'API Stripe
    const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + key,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });

    const data = await r.json();
    if (!r.ok) {
      console.error('Erreur Stripe :', data);
      res.status(502).json({ error: (data.error && data.error.message) || 'Erreur Stripe' });
      return;
    }

    // On renvoie l'adresse de la page de paiement
    res.status(200).json({ url: data.url });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
};

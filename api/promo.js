// =============================================================
//  Doovlab — api/promo.js
//  Appelé par le panier quand on clique sur « Appliquer » :
//  dit si le code promo est valable et quelle réduction il donne.
// =============================================================
const { checkPromo } = require('./_promo');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Méthode non autorisée' });
    return;
  }
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    res.status(500).json({ error: 'Clé Stripe absente.' });
    return;
  }
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const r = await checkPromo(key, body.code, body.email);
    if (!r.ok) {
      res.status(200).json({ ok: false, reason: r.reason, message: r.message });
      return;
    }
    const p = r.promo;
    // On ne renvoie au navigateur que ce qu'il faut pour afficher la réduction
    res.status(200).json({ ok: true, code: p.code, percent_off: p.percent_off, amount_off: p.amount_off });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, message: 'Vérification impossible pour le moment, réessayez.' });
  }
};

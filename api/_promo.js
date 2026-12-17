// =============================================================
//  Doovlab — api/_promo.js
//  Vérifie un code promo auprès de Stripe (codes créés dans le
//  Dashboard Stripe : Catalogue de produits › Bons de réduction).
//  Fichier commençant par « _ » : ce n'est pas une adresse publique,
//  il est seulement utilisé par api/promo.js et api/checkout.js.
// =============================================================

async function stripeGet(key, path) {
  const r = await fetch('https://api.stripe.com/v1/' + path, {
    headers: { 'Authorization': 'Bearer ' + key },
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = (data.error && data.error.message) || ('HTTP ' + r.status);
    throw new Error('Stripe : ' + msg);
  }
  return data;
}

// Renvoie { ok: true, promo } ou { ok: false, reason, message }
async function checkPromo(key, rawCode, rawEmail) {
  const code = String(rawCode || '').trim().toUpperCase().slice(0, 40);
  const email = String(rawEmail || '').trim().toLowerCase().slice(0, 200);
  if (!code) return { ok: false, reason: 'empty', message: 'Entrez un code promo.' };

  const list = await stripeGet(key, 'promotion_codes?active=true&limit=10&code=' + encodeURIComponent(code));
  const pc = (list.data || []).find(p => String(p.code || '').toUpperCase() === code);
  if (!pc) return { ok: false, reason: 'unknown', message: "Ce code promo n'existe pas ou n'est plus actif." };

  const now = Math.floor(Date.now() / 1000);
  if (pc.expires_at && pc.expires_at < now) {
    return { ok: false, reason: 'expired', message: 'Ce code promo a expiré.' };
  }
  if (pc.max_redemptions && pc.times_redeemed >= pc.max_redemptions) {
    return { ok: false, reason: 'used', message: 'Ce code promo a déjà été utilisé.' };
  }

  // Bon de réduction lié (selon la version de l'API Stripe : pc.coupon ou pc.promotion.coupon)
  let coupon = pc.coupon || (pc.promotion && pc.promotion.coupon);
  if (typeof coupon === 'string') coupon = await stripeGet(key, 'coupons/' + encodeURIComponent(coupon));
  if (!coupon || coupon.valid === false) {
    return { ok: false, reason: 'invalid', message: "Ce code promo n'est plus valable." };
  }

  // Code réservé à un client : il faut l'e-mail de ce client
  let customerId = null;
  if (pc.customer) {
    const reservedId = typeof pc.customer === 'string' ? pc.customer : pc.customer.id;
    if (!email) {
      return { ok: false, reason: 'email_required', message: "Ce code est personnel : entrez l'adresse e-mail à laquelle vous l'avez reçu." };
    }
    const custs = await stripeGet(key, 'customers?limit=20&email=' + encodeURIComponent(email));
    const match = (custs.data || []).some(c => c.id === reservedId);
    if (!match) {
      return { ok: false, reason: 'email_mismatch', message: "Ce code n'est pas valable avec cette adresse e-mail." };
    }
    customerId = reservedId;
  }

  return {
    ok: true,
    promo: {
      id: pc.id,
      code: pc.code,
      percent_off: coupon.percent_off || null,
      amount_off: coupon.amount_off || null,      // en centimes
      customer: customerId,
      email: customerId ? email : null,
    },
  };
}

module.exports = { checkPromo };

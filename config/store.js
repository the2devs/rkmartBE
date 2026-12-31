// Store-wide business rules. Change these here to change them everywhere.
module.exports = {
  DELIVERY_PROMISE_MINUTES: 30,
  DELIVERY_FEE: 30, // charged on orders below the free-delivery amount
  FREE_DELIVERY_THRESHOLD: 500, // item total (before any coupon) at or above this ships free
  HANDLING_FEE: 0, // no handling / packaging charge for now
  // Coupons are switched off for now (no codes are accepted). To bring them back, add codes here, e.g.
  //   RKMART50: { discount: 50, message: '₹50 flat discount applied!' },
  // and set COUPONS_ENABLED to true in RKMart-frontend/src/store/cartSlice.js.
  COUPONS: {}
};

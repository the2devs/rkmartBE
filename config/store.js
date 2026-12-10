// Store-wide business rules. Change these here to change them everywhere.
module.exports = {
  DELIVERY_PROMISE_MINUTES: 30,
  DELIVERY_FEE: 25,
  FREE_DELIVERY_THRESHOLD: 299,
  HANDLING_FEE: 4,
  COUPONS: {
    RKMART50: { discount: 50, message: '₹50 flat discount applied!' },
    WELCOME20: { discount: 35, message: '₹35 welcome discount applied!' }
  }
};

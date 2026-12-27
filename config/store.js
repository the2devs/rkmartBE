// Store-wide business rules. Change these here to change them everywhere.
module.exports = {
  DELIVERY_PROMISE_MINUTES: 30,
  DELIVERY_FEE: 50, // flat fee on every order
  HANDLING_FEE: 0, // no handling / packaging charge for now
  COUPONS: {
    RKMART50: { discount: 50, message: '₹50 flat discount applied!' },
    WELCOME20: { discount: 35, message: '₹35 welcome discount applied!' }
  }
};

module.exports = function errorMiddleware(error, req, res, next) {
  if (!error.statusCode || error.statusCode >= 500) console.error(error);
  if (res.headersSent) return next(error);
  return res.status(error.statusCode || 500).json({
    message: error.statusCode ? error.message : 'Internal server error'
  });
};

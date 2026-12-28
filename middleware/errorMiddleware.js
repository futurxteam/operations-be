function errorMiddleware(err, req, res, next) {
  const statusCode = err.statusCode || 500;
  if (statusCode >= 500) {
    console.error('[Error]', err);
  }
  res.status(statusCode).json({
    success: false,
    message: err.message || 'Internal Server Error',
    ...(err.details ? { details: err.details } : {}),
  });
}

module.exports = { errorMiddleware };

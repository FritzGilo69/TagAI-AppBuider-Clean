const http = require('node:http');

/** Poll the local health endpoint with a finite retry budget. */
function waitForServer(url, { maxAttempts = 60, retryDelayMs = 500, requestTimeoutMs = 1500 } = {}) {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    return Promise.reject(new TypeError('maxAttempts must be a positive integer.'));
  }
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const attempt = () => {
      attempts += 1;
      const req = http.get(`${url}/api/health`, (res) => {
        res.resume();
        if (res.statusCode === 200) {
          resolve();
          return;
        }
        const error = new Error(`Health check returned HTTP ${res.statusCode} at ${url}/api/health (attempt ${attempts}/${maxAttempts}).`);
        if (attempts >= maxAttempts) reject(error);
        else setTimeout(attempt, retryDelayMs);
      });
      req.setTimeout(requestTimeoutMs, () => req.destroy(new Error('health check timed out')));
      req.once('error', (error) => {
        if (attempts >= maxAttempts) {
          reject(new Error(`Health check failed after ${maxAttempts} attempts: ${error.message}`));
        } else {
          setTimeout(attempt, retryDelayMs);
        }
      });
    };
    attempt();
  });
}

module.exports = { waitForServer };

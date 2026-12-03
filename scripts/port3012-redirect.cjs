const http = require('http');
const targetPort = process.env.TARGET_PORT || 3000;
const server = http.createServer((req, res) => {
  res.writeHead(302, {
    'Location': `http://127.0.0.1:${targetPort}${req.url}`,
    'Access-Control-Allow-Origin': '*'
  });
  res.end();
});
server.on('error', (err) => {
  console.log('Redirect server error:', err.message);
});
server.listen(3012, '127.0.0.1', () => {
  console.log(`Port 3012 redirecting to http://127.0.0.1:${targetPort}`);
});

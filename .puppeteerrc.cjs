// The test browser stays in this repo, apart from any browser in use.
const { join } = require('node:path');
module.exports = { cacheDirectory: join(__dirname, '.cache', 'puppeteer') };

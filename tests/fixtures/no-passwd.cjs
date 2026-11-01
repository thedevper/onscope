// Preload: os.userInfo() throws, as it does for a uid with no passwd entry (some containers).
const os = require('node:os');
const { syncBuiltinESMExports } = require('node:module');
os.userInfo = () => { throw new Error('uv_os_get_passwd returned ENOENT'); };
syncBuiltinESMExports();

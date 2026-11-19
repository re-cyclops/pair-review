// This checkout runs a private, authenticated GitHub review surface on loopback.
function isLocalBrowserRequest({ headers: { host, origin } }) {
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host || '') &&
    (origin === undefined || origin === `http://${host}`);
}

module.exports = { isLocalBrowserRequest };

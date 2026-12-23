// Package identity resolves the signed-in user from the headers oauth2-proxy
// injects (via Istio ext_authz) once a request has passed the Pocket ID SSO
// gate, and looks up their display profile.
package identity

// Headers oauth2-proxy sets on requests it has authenticated (listed in the
// ext_authz extension provider's headersToUpstreamOnAllow).
const (
	UserHeader        = "X-Auth-Request-User"
	EmailHeader       = "X-Auth-Request-Email"
	AccessTokenHeader = "X-Auth-Request-Access-Token"
)

// Kubernetes-style discovery: every resource, and the verbs each takes.
const resource = (name: string, singularName: string, kind: string, verbs: string[]) => ({
  name,
  singularName,
  namespaced: false,
  group: 'delivery.fairgarden.org',
  version: 'v1alpha1',
  kind,
  verbs,
})

export const GET = () =>
  Response.json({
    apiVersion: 'v1',
    kind: 'APIResourceList',
    groupVersion: 'delivery.fairgarden.org/v1alpha1',
    resources: [
      resource('deliveries', 'delivery', 'Delivery', ['create', 'get']),
      resource('mailings', 'mailing', 'Mailing', ['create', 'delete', 'get', 'patch']),
      resource('mailings/deliveries', '', 'Delivery', ['list']),
      resource('incomingmessages', 'incomingmessage', 'IncomingMessage', ['get', 'list']),
      { ...resource('policydeliveries', 'policydelivery', 'PolicyDelivery', ['create']), group: 'policy.fairgarden.org' },
      { ...resource('securityevents', 'securityevent', 'SecurityEvent', ['create']), group: 'policy.fairgarden.org' },
      resource('keyrotations', 'keyrotation', 'KeyRotation', ['create']),
    ],
  })

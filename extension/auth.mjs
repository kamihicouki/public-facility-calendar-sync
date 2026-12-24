export const validClientId = id => typeof id === 'string' && /^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(id)

export async function authorize(identity, scopes) {
  const {token, grantedScopes} = await identity.getAuthToken({interactive:true})
  if (!token || (grantedScopes && scopes.some(s => !grantedScopes.includes(s)))) {
    if (token) await identity.removeCachedAuthToken({token})
    throw Error('Google カレンダーの一覧と予定へのアクセスを両方許可してください。')
  }
  return token
}

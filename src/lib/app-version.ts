import pkg from '../../package.json'

/**
 * Versão do app — fonte única é o `package.json` (o `versionName` do Android
 * acompanha exatamente este valor). Exibida discretamente no perfil.
 */
export const APP_VERSION: string = pkg.version

declare const __BUILD_INFO__: { revision: string; date: string } | undefined;
/** Build date (Taipei) and short git revision, injected by vite.config.ts; tests without the define get a placeholder. */
export const BUILD_INFO: { revision: string; date: string } = typeof __BUILD_INFO__ === 'undefined' ? { revision: 'dev', date: '' } : __BUILD_INFO__;

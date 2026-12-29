/**
 * Gitalk ships JSDoc types for its main entry, but not for the prebuilt
 * minified browser bundle we dynamically import to keep the chunk small.
 * The component supplies a local structural type for the constructor it uses.
 */
declare module 'gitalk/dist/gitalk.min.js' {
  const Gitalk: unknown;
  export default Gitalk;
}

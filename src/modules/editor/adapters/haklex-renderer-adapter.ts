/**
 * The public site already owns the shared Haklex RichRenderer composition
 * (including static CodeBlock/Mermaid renderers and image lightbox events).
 * The admin preview adapter re-exports that same composition so both reading
 * surfaces stay byte-for-byte consistent.
 */
export { RichArticleContent as BlogHaklexRenderer } from '@/components/article/RichArticleContent';

import type { EditorMetadataForm } from '../types';

interface EditorSettingsPanelProps {
  metadata: EditorMetadataForm;
  onChange: <K extends keyof EditorMetadataForm>(key: K, value: EditorMetadataForm[K]) => void;
}

/**
 * The right rail's article metadata form. It is intentionally flat: labels and
 * hairline sections, no nested cards. Existing metadata semantics (category
 * name, comma-separated tags, cover URL, featured flag) are kept unchanged.
 */
export function EditorSettingsPanel({ metadata, onChange }: EditorSettingsPanelProps) {
  return (
    <div className="editor-settings">
      <div className="editor-settings-head">
        <h2 className="editor-settings-title">文章设置</h2>
        <p className="editor-settings-description">补充摘要、分类与封面。修改会先进入草稿。</p>
      </div>

      <label className="admin-field">
        <span className="admin-field-label">摘要</span>
        <textarea
          className="admin-input"
          maxLength={1000}
          onChange={(event) => onChange('excerpt', event.target.value)}
          placeholder="显示在文章列表与分享卡片上的摘要"
          value={metadata.excerpt}
        />
        <span className="admin-field-hint">建议 1–2 句，保持简洁。</span>
      </label>

      <hr className="editor-settings-divider" />

      <label className="admin-field">
        <span className="admin-field-label">分类</span>
        <input
          className="admin-input"
          maxLength={80}
          onChange={(event) => onChange('category', event.target.value)}
          placeholder="例如：AI 笔记"
          value={metadata.category}
        />
      </label>

      <label className="admin-field">
        <span className="admin-field-label">标签</span>
        <input
          className="admin-input"
          onChange={(event) => onChange('tagsText', event.target.value)}
          placeholder="agent, writing, cloudflare"
          value={metadata.tagsText}
        />
        <span className="admin-field-hint">用逗号分隔，最多 20 个标签。</span>
      </label>

      <hr className="editor-settings-divider" />

      <label className="admin-field">
        <span className="admin-field-label">封面图片 URL</span>
        <input
          className="admin-input"
          maxLength={2000}
          onChange={(event) => onChange('coverImage', event.target.value)}
          placeholder="/api/media/…/content 或 https://…"
          value={metadata.coverImage}
        />
      </label>

      <label className="admin-field">
        <span className="admin-field-label">封面替代文本</span>
        <input
          className="admin-input"
          maxLength={300}
          onChange={(event) => onChange('coverAlt', event.target.value)}
          placeholder="描述封面图片"
          value={metadata.coverAlt}
        />
      </label>

      <label className="admin-checkbox-label">
        <input
          checked={metadata.featured}
          className="admin-checkbox"
          onChange={(event) => onChange('featured', event.target.checked)}
          type="checkbox"
        />
        设为精选文章
      </label>
    </div>
  );
}

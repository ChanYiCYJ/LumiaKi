import { createContext, useContext } from 'react';
import type { EditorAiContextValue } from '../types';

export const EditorAiContext = createContext<EditorAiContextValue | null>(null);

export function useEditorAi(): EditorAiContextValue {
  const value = useContext(EditorAiContext);
  if (!value) throw new Error('useEditorAi must be used inside EditorAiContext');
  return value;
}

import { marked } from 'marked'
import { stripSchemaBlocks } from './format'

marked.setOptions({ gfm: true, breaks: true })

export function renderMarkdown(text: string): string {
	const cleaned = stripSchemaBlocks(text)
	const escaped = cleaned.replace(/</g, '&lt;').replace(/>/g, '&gt;')
	return marked.parse(escaped, { async: false }) as string
}

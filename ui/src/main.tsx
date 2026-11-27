import { mountWebMcp } from './agent'
import './styles.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'

mountWebMcp()

const savedTheme = localStorage.getItem('agent-board-theme')
const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
document.documentElement.dataset.theme = savedTheme ?? (prefersDark ? 'dark' : 'light')

createRoot(document.getElementById('root')!).render(<App />)

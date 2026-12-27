import { createRoot } from 'react-dom/client'
import './styles.css'
import { Guard } from './ui/Guard'
import { App } from './ui/App'

createRoot(document.getElementById('root')!).render(<Guard><App /></Guard>)

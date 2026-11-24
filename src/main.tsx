import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './ui/fonts/fonts.css';
import './ui/tokens.css';
import './ui/hud.css';
import { App } from './app/App';
import { Gallery } from './app/Gallery';

const gallery = new URLSearchParams(location.search).has('gallery');

createRoot(document.getElementById('root')!).render(<StrictMode>{gallery ? <Gallery /> : <App />}</StrictMode>);

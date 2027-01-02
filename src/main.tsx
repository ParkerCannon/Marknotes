import { createRoot } from 'react-dom/client';
import App from './App';
import { StandaloneNoteWindow } from './NoteWindow';
import { saveBeforeClose } from './noteSaves';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing root element');

saveBeforeClose();
const standalone = new URLSearchParams(window.location.search).get('noteWindow') === '1';
createRoot(root).render(standalone ? <StandaloneNoteWindow /> : <App />);

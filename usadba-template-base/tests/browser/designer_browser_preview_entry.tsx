import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { DesignPreviewPage } from '../../src/components/admin/DesignPreviewPage';
import '../../src/index.css';

// Synthetic same-origin preview frame only. Not registered by the application.
createRoot(document.getElementById('root')!).render(<MemoryRouter><DesignPreviewPage /></MemoryRouter>);

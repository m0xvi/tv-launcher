import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { DesignerSessionWorkspace } from '../../src/components/admin/DesignerSessionWorkspace';
import '../../src/index.css';
import '../../src/components/admin/designer-workspace.css';

// Synthetic browser test entry only. Never imported by the application.
createRoot(document.getElementById('root')!).render(<MemoryRouter><DesignerSessionWorkspace /></MemoryRouter>);

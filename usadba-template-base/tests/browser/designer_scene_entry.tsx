import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { DesignerScene } from '../../server/designerScene';
import { DesignerSceneEditor } from '../../src/components/admin/DesignerSceneEditor';
import '../../src/components/admin/designer-workspace.css';

function Demo() {
  const [scene, setScene] = useState<DesignerScene>({ version: 1, elements: [{ id: 'welcome', kind: 'text', x: 10, y: 10, width: 40, height: 20, visible: true, z: 1, text: 'Тестовый отель', fontSize: 48, color: '#ffffff' }] });
  return <div className="designer-shell"><main className="designer-workspace"><DesignerSceneEditor value={scene} onChange={setScene} images={[{ id: 'med-a-b', label: 'Фон' }]} fonts={[{ id: 'font-0123456789abcdef0123456789abcdef', label: 'Шрифт' }]} /><pre data-testid="scene-data">{JSON.stringify(scene)}</pre></main></div>;
}
createRoot(document.getElementById('root')!).render(<Demo />);

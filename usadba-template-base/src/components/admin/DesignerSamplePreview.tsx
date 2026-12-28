import type { TvAppearance } from '../../../server/tvAppearance';
import { makeDesignerSample, type DesignerPreviewView } from '../../lib/designerSamplePreview';
import type { DesignPreviewScreen } from '../../lib/designPreview';
import { TvDisplay } from '../tv/TvDisplay';

/** Future isolated sample preview; intentionally not registered as a route. */
export function DesignerSamplePreview({ view, draft, screen }: { view: DesignerPreviewView; draft: TvAppearance | null; screen: DesignPreviewScreen }) {
  const sample = makeDesignerSample(view, draft, screen);
  return sample
    ? <TvDisplay key={screen} designPreview={sample} designPreviewScreen={screen} />
    : <div role="alert">Невозможно показать предпросмотр: настройки некорректны.</div>;
}

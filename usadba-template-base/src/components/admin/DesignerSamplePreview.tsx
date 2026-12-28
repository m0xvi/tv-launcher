import type { TvAppearance } from '../../../server/tvAppearance';
import { makeDesignerSample, type DesignerPreviewImages, type DesignerPreviewView } from '../../lib/designerSamplePreview';
import type { DesignPreviewScreen } from '../../lib/designPreview';
import { TvDisplay } from '../tv/TvDisplay';

/** Future isolated sample preview; intentionally not registered as a route. */
export function DesignerSamplePreview({ view, draft, screen, images }: { view: DesignerPreviewView; draft: TvAppearance | null; screen: DesignPreviewScreen; images?: DesignerPreviewImages }) {
  const sample = makeDesignerSample(view, draft, screen, images);
  return sample
    ? <TvDisplay key={screen} designPreview={sample} designPreviewScreen={screen} />
    : <div role="alert">Невозможно показать предпросмотр: настройки некорректны.</div>;
}

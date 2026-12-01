import {useEffect, useRef} from 'react';
import {Camera} from 'lucide-react';
import {createCaptureTools} from '../../../library/integrations/browser/capture.mjs';
import '../../../library/integrations/browser/capture.css';

export function CaptureButton({onError}: {onError: (error: unknown) => void}) {
  const capture = useRef<ReturnType<typeof createCaptureTools> | undefined>(undefined);
  useEffect(() => {
    const tools = createCaptureTools(async (element, options) => {
      const {default: render} = await import('html2canvas');
      return render(element, options);
    });
    capture.current = tools;
    return () => {tools.dispose(); capture.current = undefined;};
  }, []);
  return <button className="icon-button" title="Camera, workspace snapshot and annotation layers" aria-label="Camera and snapshot"
    onClick={() => {try {capture.current?.open(document.documentElement, 'Progressive_Insurance');} catch (error) {onError(error);}}}>
    <Camera size={17}/>
  </button>;
}

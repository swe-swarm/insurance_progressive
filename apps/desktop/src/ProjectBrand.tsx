import {useEffect, useState} from 'react';
import {bridgeRequest, isNative} from './bridge';
import type {ProjectBrandInventory} from '../../../library/integrations/copilot/media-review.types';

export function ProjectBrand({projectId, projectName, version, reportError}: {
  projectId: string; projectName: string; version: number; reportError: (error: unknown) => void;
}) {
  const [inventory, setInventory] = useState<ProjectBrandInventory>();
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!isNative || !projectId) return;
    let current = true;
    void bridgeRequest<ProjectBrandInventory>('brand.project', {projectId}).then(result => {
      if (current) setInventory(result);
    }).catch(error => {if (current) reportError(error);}).finally(() => {if (current) setLoading(false);});
    return () => {current = false;};
  }, [projectId, version, reportError]);
  const theme = inventory?.theme;
  const roles = theme ? {background: theme.background, foreground: theme.foreground, accent: theme.accent, ...theme.palette} : {};
  return <section className="brand-inventory">
    <h2>{projectName} brand assets</h2>
    {loading ? <p role="status">Loading project brand assets…</p> : <>
      {theme ? <><h3>{theme.name}</h3><div className="brand-swatches">
        {Object.entries(roles).filter((entry): entry is [string, string] => typeof entry[1] === "string").map(([name, color]) => <div key={name} title={name}>
          <i style={{backgroundColor: color}}/><span>{name}</span><code>{color}</code>
        </div>)}
      </div>
      <p>Heading font {theme.headingFont ?? theme.fontFamily}</p><p>Body font {theme.fontFamily}</p>
      <p>{theme.source?.basis}</p><small>{inventory.themePath}</small></> : <p>No project theme has been saved yet.</p>}
      {!!inventory?.assets.length && <div className="brand-assets">{inventory.assets.map(asset => <article key={asset.path}>
        {asset.url && <img src={asset.url} alt={asset.title} loading="lazy"/>}
        <strong>{asset.title}</strong><small>{asset.path}</small>
      </article>)}</div>}
      {!!inventory?.sources.length && <details className="review-evidence"><summary>Sources and evidence ({inventory.sources.length})</summary>
        {inventory.sources.map(source => <p key={source.path}><strong>{source.title}</strong><br/>{source.url ?? source.path}</p>)}
      </details>}
    </>}
  </section>;
}

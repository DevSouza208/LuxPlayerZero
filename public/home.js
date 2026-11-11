import {createHeroSlides} from './hero-slides.js';
import {createTvMapGuide} from './tvmap-guide.js';
import {createDailyHighlightsClient} from './daily-highlights-client.js';
import {resolveHighlights,highlightDay} from './daily-highlights-model.js';
import {createTvExperience} from './tv-experience.js';
import {iconMarkup,setIcon,setIconLabel} from './lux-icons.js';
import {createArtworkMetadataCache} from './artwork-metadata-cache.js';
import {detailFacts,renderFactBadges} from './tmdb-rich-view.js';
import {isGuestMode,createGuestStore} from './guest-mode.js';
import {relationIndex,resolveRelations} from './catalog-relations.js';
import {createQuickGuide} from './quick-guide.js';
import { createCatalogSearch } from './catalog-search-client.js';
import { recommendationIndex, recommend, afterWatchRecommendations } from './recommendations.js';
import { DEFAULT_SETTINGS, normalizeSettings, buildShowcase, classifyItem, itemKey, safeImage, shouldResume } from './home-model.js';
import { tmdbQueryForItem, metadataNeeded, catalogArtwork, requestTmdb, useCachedArtwork } from './tmdb-client.js';
import { titleForDisplay } from './cinema-title.js';
import { tagColor } from './lux-tag-palette.js';
import {createEpisodeContinuation} from './episode-continuation.js';
import {buildSeriesIndex,nextEpisode} from './cinema-series.js';
import {groupTvEntries,TV_CATEGORY_LABELS} from './cinema-tv-groups.js';
import {createFullDetails} from './cinema-detail-page.js';
import {createSeasonMetadataClient} from './episode-metadata.js';
import {createPresentationMetadataClient} from './presentation-metadata.js';
import { genreLabel } from './media-taxonomy.js';
import { browseRoleFromHash, browsePageData, browseGroups, browseFacets } from './cinema-browse.js';

import { createProfileStore } from './profile-store.js';
const $ = id => document.getElementById(id);
const guest=isGuestMode();
let personal;
const profileReady=(guest?Promise.resolve(createGuestStore()):createProfileStore()).then(store=>{personal=store;}).catch(()=>{location.replace('/account/');throw Error('Perfil indisponível');});
export function prepareHomeProfile(){return profileReady;}
export function homeProfileId(){return personal?.profileId||null;}
if(guest){
 const link=document.querySelector('.cinema-account-link');if(link){link.setAttribute('href','/');link.setAttribute('aria-label','Entrar na conta');link.setAttribute('title','Entrar na conta');}
 const guide=document.querySelector('.guide-link');if(guide)guide.hidden=true;
 const notice=document.createElement('p');notice.className='guest-notice';notice.textContent='Modo visitante · Abra sua lista para explorar. Favoritos e preferências duram apenas enquanto esta página estiver aberta.';
 document.querySelector('main')?.prepend(notice);
 for(const el of document.querySelectorAll('.admin-notice,#admin-save-status'))el.textContent='No modo visitante, alterações ficam apenas nesta página e não são sincronizadas.';
}
const read = (key, fallback) => personal.read(key, fallback);
const write = (key, value) => personal.write(key, value);
function validEntries(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 70).filter(x => x && typeof x.key === 'string' &&
    typeof x.name === 'string' && typeof x.group === 'string')
    .map(x => ({ key: x.key.slice(0, 24), name: x.name.slice(0, 130),
      group: x.group.slice(0, 130), at: Number(x.at) || 0,
      position: Number(x.position) || 0, duration: Number(x.duration) || 0 }));
}
function record(item, position = 0, duration = 0) {
  return { key: itemKey(item), name: String(item.name || '').slice(0, 130),
    group: String(item.group || '').slice(0, 130), at: Date.now(),
    position: Number.isFinite(position) ? position : 0,
    duration: Number.isFinite(duration) ? duration : 0 };
}
function appendText(parent, tag, className, value) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = value;
  parent.append(node);
  return node;
}

export function createHome({ play } = {}) {
  let items = [];
  let configRaw = read('settings', {});
  let config = normalizeSettings(configRaw);
  let favorites = validEntries(read('favorites', []));
  let recent = validEntries(read('recent', []));
  let watched = new Set(read('watched', []));
  let seasons = read('seasons', {});
  let showcase = buildShowcase([], config);
  let seriesIndex=buildSeriesIndex([]),tvIndex=groupTvEntries([]);
  let recommendationMap = new Map(), recommendations = [];
  let movieRelations=null,seriesRelations=null;
  let relationSource=null,relationRules='';
  let dailySelection=null,daily={movies:[],series:[],metadata:new Map()};
  const dailyHeroSeed=Math.random();
  const heroSlides=createHeroSlides({root:document.querySelector('.feature-hero'),key:itemKey,seed:dailyHeroSeed,onChange:()=>renderHero()});
  const highlightsLabel=()=>dailySelection?.day===highlightDay(Date.now())?'EM ALTA HOJE':'DESTAQUES · '+(dailySelection?.day||'').split('-').reverse().join('/');
  const updateDaily=selection=>{dailySelection=selection;resolveDaily();render();};
  const dailyClient=guest?null:createDailyHighlightsClient({profileId:personal.profileId,onChange:updateDaily});
  let dailySource=null,dailyVersion=null,dailyRules='';
  function resolveDaily(){
    const rules=JSON.stringify([config.tvKeywords,config.moviesKeywords,config.seriesKeywords]);
    if(dailySource===items&&dailyVersion===dailySelection?.id&&dailyRules===rules)return;
    dailySource=items;dailyVersion=dailySelection?.id;dailyRules=rules;
    daily=resolveHighlights(dailySelection,{movies:showcase.catalogs.movies,series:seriesIndex.representatives});
  }
  // A carga começa depois de concluir a montagem síncrona da home.
  if(dailyClient){queueMicrotask(()=>void dailyClient.load());document.addEventListener('visibilitychange',()=>{if(!document.hidden)void dailyClient.load();});window.addEventListener('lux-daily-highlights-published',event=>void dailyClient.published(event.detail));}
  let heroItem = null;
  let active = null;
  let lastProgress = 0;
  let dismissedDuringPlayback = null;
  window.addEventListener('lux-sync-status',event=>{if(event.detail?.state==='warning'&&event.detail.message)flash(event.detail.message,true);});

  // O formulário de origem continua na sidebar, intacto e sempre acessível.
  const sourceDrawer = $('source-drawer');
  const sourceOverlay = $('source-overlay');
  const detailsDialog = $('details-dialog');
  let detailsItem = null;
  let pinnedItem = null;
  let drawerReturnFocus = null;
  let searchTimer = null;
  // Enriquecer somente títulos visíveis: 10 automáticos por sessão, não os 262 mil.
  // Limite de 3 buscas simultâneas e 8 adicionais reservadas aos detalhes.
  const tmdbResolved = new Map();
  const tmdbRetryAfter = new Map();
  const artworkMetadataCache = createArtworkMetadataCache();
  const tmdbPending = new Map();
  const tmdbQueued = new Set();
  const tmdbQueue = [];
  const preparation = new Map();
  let artworkRenderFrame = null;
  let tmdbCalls = 0;
  let autoEnriched = 0;
  let tmdbInFlight = 0;
  let tmdbEpoch = 0;
  let tmdbReadiness = null;
  const MAX_TMDB_CALLS = 500;
  const MAX_AUTO_ENRICH = 500;
  const MAX_SIMULTANEOUS_TMDB = 3;

  const richCache=new Map(),richPending=new Map();
  const detailMetadataClient=createPresentationMetadataClient();
  async function extendedMetadata(data,target){
    const type=queryFor(target)?.type;if(config.summaryEngine==='off'||data?.status!=='matched'||!data.tmdbId||!type)return null;
    const key=type+':'+data.tmdbId;
    if(richPending.has(key))return richPending.get(key);
    const promise=detailMetadataClient({tmdbId:data.tmdbId,type}).then(details=>{richCache.delete(key);richCache.set(key,details);if(richCache.size>128)richCache.delete(richCache.keys().next().value);return details;}).finally(()=>richPending.delete(key));
    richPending.set(key,promise);return promise;
  }
  const seasonMetadata=createSeasonMetadataClient();
  const fullDetails=createFullDetails({
    seasonFor:(id,number)=>config.summaryEngine==='off'?null:seasonMetadata(id,number),
    onPlay:entry=>start(entry),
    onRelated:entry=>{if(getById(entry?.id)===entry)showDetails(entry);},
    metadataFor:entry=>metadataFor(entry),
    extendedFor:async (data,target)=>{
      const details=await extendedMetadata(data,target);if(!details)return null;
      const index=queryFor(target)?.type==='movie'
        ?(movieRelations??=relationIndex(showcase.catalogs.movies))
        :(seriesRelations??=relationIndex(seriesIndex.representatives,'series'));
      const options={excludeId:data.tmdbId,excludeItem:target};
      const present=rows=>resolveRelations(index,rows,options).filter(row=>getById(row.item.id)===row.item);
      return {...details,collectionItems:present(details.collection?.parts),similarItems:present(details.similar)};
    },
    isFavorite:entry=>favorites.some(row=>row.key===itemKey(entry)),
    onFavorite:entry=>toggleFavorite(entry),
    getSeason:key=>seasons[key],
    onSeason:(key,number)=>{seasons={...seasons,[key]:number};void write('seasons',seasons).catch(error=>flash(error.message,true));},
    getProgress:entry=>recent.find(row=>row.key===itemKey(entry)),
    isWatched:entry=>watched.has(itemKey(entry)),
    onWatched:entry=>markWatched(entry)

  });
  const quickGuide=createQuickGuide($('reproduzir'));
  const continuation=createEpisodeContinuation({host:$('reproduzir'),onPlay:start,onDetails:showDetails,onReturn:()=>fullDetails.resume()});
  const returnButton=document.createElement('button');returnButton.type='button';returnButton.className='lux-return-details';returnButton.textContent='Voltar aos detalhes';returnButton.hidden=true;
  returnButton.addEventListener('click',()=>{continuation.cancel();fullDetails.resume()});$('reproduzir')?.append(returnButton);
  const adminDialog = $('admin-dialog');
  let toastTimeout = null;
  function flash(message, warning = false) {
    const feedback = $('cinema-feedback');
    if (!feedback) return;
    feedback.textContent = message;
    feedback.dataset.warning = warning ? 'true' : 'false';
    feedback.hidden = false;
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => { feedback.hidden = true; }, 6500);
  }
  async function tmdbConfigured() {
    try {
      const response = await fetch('/api/metadata/status', {
        credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer'
      });
      if (!response.ok) return false;
      const data = await response.json();
      return data?.configured === true;
    } catch { return false; }
  }
  async function showTmdbStatus() {
    const status = $('admin-tmdb-status');
    if (status) status.textContent = 'Verificando integração privada do TMDB…';
    const configured = await tmdbConfigured();
    if (status) {
      status.textContent = configured ?
        'Chave do TMDB e banco D1 detectados na Cloudflare. Imagens são buscadas sob demanda, com cache e limite de consultas.' :
        'TMDB ainda não configurado neste ambiente: cadastre TMDB_API_KEY como Secret e confirme o binding DB (D1) na Cloudflare Pages.';
      status.dataset.ready = configured ? 'true' : 'false';
    }
    return configured;
  }

  const railsRoot = $('home-rails');
  const removeDialog = $('continue-remove-dialog');
  const removeName = $('continue-remove-name');
  const removeConfirm = $('continue-remove-confirm');
  let pendingRemoveKey = null;
  let removeTrigger = null;
  let removeSucceeded = false;

  function requestHistoryRemoval(item, trigger) {
    const key = itemKey(item);
    if (!removeDialog || !recent.some(row => row.key === key)) return;
    pendingRemoveKey = key;
    removeTrigger = trigger;
    removeSucceeded = false;
    removeName.textContent = titleForDisplay(item);
    removeConfirm.disabled = false;
    openDialog(removeDialog);
    $('continue-remove-cancel')?.focus({preventScroll:true});
  }

  $('continue-remove-cancel')?.addEventListener('click', () => closeDialog(removeDialog));
  removeDialog?.addEventListener('click', event => {
    if (event.target === removeDialog) closeDialog(removeDialog);
  });
  removeDialog?.addEventListener('close', () => {
    const target = removeSucceeded
      ? railsRoot.querySelector('[data-remove-history]') || $('nav-home')
      : removeTrigger;
    if (target?.isConnected) target.focus({preventScroll:true});
    pendingRemoveKey = null;
    removeTrigger = null;
    removeSucceeded = false;
  });
  removeConfirm?.addEventListener('click', async () => {
    const key = pendingRemoveKey;
    if (!key || removeConfirm.disabled) return;
    const next = recent.filter(row => row.key !== key);
    if (next.length === recent.length) { closeDialog(removeDialog); return; }
    removeConfirm.disabled = true;
    try {
      await write('recent', next);
      recent = next;
      // A reprodução em andamento não deve recriar o card removido.
      if (active && itemKey(active) === key) dismissedDuringPlayback = key;
      if (!favorites.some(row => row.key === key)) showcase.matches.delete(key);
      updateRecommendations();
      render();
      removeSucceeded = true;
      closeDialog(removeDialog);
      flash('Removido de Continuar assistindo.');
    } catch (error) {
      removeConfirm.disabled = false;
      flash(error.message || 'Não foi possível remover do histórico.', true);
    }
  });
  const browseRoot = $('cinema-browse');
  const browseGrid = $('browse-grid');
  const filterMenu=document.querySelector('.browse-filter-menu');
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&filterMenu?.open){event.preventDefault();filterMenu.open=false;filterMenu.querySelector('summary')?.focus();}});
  document.addEventListener('click',event=>{if(filterMenu?.open&&!filterMenu.contains(event.target))filterMenu.open=false;});
  const browseGroupSelect = $('browse-group');
  const tvCategorySelect = $('browse-tv-category');
  const browseMore=$('browse-more'),browseStatus=$('browse-load-status');
  let loadedKey='',loadedPages=new Map(),hasMore=false,loadingMore=false;
  const browseObserver=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
    if(entries.some(entry=>entry.isIntersecting))loadMoreBrowse();
  },{rootMargin:'200px 0px'}):null;
  function loadMoreBrowse(){
    if(!browseRole||!hasMore||loadingMore||browseRoot.hidden)return;
    loadingMore=true;browseObserver?.disconnect();browsePage++;renderBrowse();
  }
  browseMore?.addEventListener('click',loadMoreBrowse);
  let browseRole = null;
  let browsePage = 1;
  let browseSearch = '';
  let browseGroup = '';
  let browseYear='',browseGenre='',browseLanguage='',browseSort='source',facetSource=null;
  const yearSelect=$('browse-year'),genreSelect=$('browse-genre'),languageSelect=$('browse-language'),sortSelect=$('browse-sort');
  let tvCategory = '', tvCategorySource = null, tvCategoryCache = null;
  const homeTvGuide=createTvMapGuide({onPlay:start});
  const tvExperience=createTvExperience({host:browseRoot,guest,getProfileId:()=>personal?.profileId,onPlay:start,onDetails:showDetails,onFilterChange:(options={})=>{if(options.clearSearch){browseSearch='';if(navSearch)navSearch.value=''}browsePage=1;browseGroup='';renderBrowse();if(!browseRole)render()}});
  let browseLastGroupSource = null;
  let browseLastGroupRole = null;
  let searchCatalog = createCatalogSearch(), remotePage = null, remoteKey = '', requestedKey = '';
  let catalogueEpoch = 0;


  function openDialog(dialog) {
    if (dialog && !dialog.open) dialog.showModal();
  }
  function closeDialog(dialog) {
    if (dialog?.open) dialog.close();
  }
  function openDrawer() {
    drawerReturnFocus = document.activeElement;
    sourceDrawer?.classList.add('is-open');
    if (sourceDrawer) {
      sourceDrawer.inert = false;
      sourceDrawer.setAttribute('aria-hidden', 'false');
    }
    if (sourceOverlay) sourceOverlay.hidden = false;
    document.body.classList.add('source-open');
    $('source-url')?.focus({ preventScroll: true });
  }
  function closeDrawer() {
    sourceDrawer?.classList.remove('is-open');
    if (sourceDrawer) {
      sourceDrawer.inert = true;
      sourceDrawer.setAttribute('aria-hidden', 'true');
    }
    if (sourceOverlay) sourceOverlay.hidden = true;
    document.body.classList.remove('source-open');
    drawerReturnFocus?.focus?.({ preventScroll: true });
  }
  for (const id of ['open-source', 'hero-connect', 'empty-connect']) {
    $(id)?.addEventListener('click', openDrawer);
  }
  $('drawer-close')?.addEventListener('click', closeDrawer);
  sourceOverlay?.addEventListener('click', closeDrawer);
  document.querySelectorAll('.source-shortcut').forEach(anchor => {
    anchor.addEventListener('click', event => { event.preventDefault(); openDrawer(); });
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && sourceDrawer?.classList.contains('is-open')) closeDrawer();
  });
  const navSearch = $('nav-search');
  navSearch?.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      if (browseRole) {
        browseSearch = navSearch.value;
        if(browseRole==='tv'&&browseSearch.trim())tvExperience.openAllForSearch();
        browsePage = 1;
        renderBrowse();
        return;
      }
      const search = $('search');
      if (search) { search.value = navSearch.value; search.dispatchEvent(new Event('input', { bubbles: true })); }
    }, 260);
  });
  navSearch?.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      clearTimeout(searchTimer);
      if (browseRole) {
        browseSearch = navSearch.value;
        if(browseRole==='tv'&&browseSearch.trim())tvExperience.openAllForSearch();
        browsePage = 1;
        renderBrowse();
        return;
      }
      const search = $('search');
      if (search) { search.value = navSearch.value; search.dispatchEvent(new Event('input', { bubbles: true })); }
      $('biblioteca')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
  const navLinks = [...document.querySelectorAll('.cinema-nav-link')];
  navLinks.forEach(link => {
    link.addEventListener('click', event => {
      const hash = link.getAttribute('href');
      if (hash === '#inicio' || browseRoleFromHash(hash)) {
        event.preventDefault();
        activateBrowse(browseRoleFromHash(hash), { push: true });
        return;
      }
      navLinks.forEach(el => { el.classList.remove('is-active'); el.removeAttribute('aria-current'); });
      link.classList.add('is-active');
      link.setAttribute('aria-current', 'page');
    });
  });
  window.addEventListener('popstate', () => activateBrowse(browseRoleFromHash(location.hash), { scroll: false }));
  window.addEventListener('hashchange', () => activateBrowse(browseRoleFromHash(location.hash), { scroll: false }));

  $('open-admin')?.addEventListener('click', () => {
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      const field = $('admin-' + key);
      if (field) field.value = config[key];
    }
    const list = $('detected-groups');
    if (list) list.textContent = showcase.groups.length ?
      showcase.groups.slice(0, 9).map(([name, count]) => name + ' (' + count + ')').join(' · ') :
      'Conecte uma playlist para identificar os grupos disponíveis.';
    const counts = showcase.counts;
    $('admin-stats').textContent = items.length ?
      items.length.toLocaleString('pt-BR') + ' títulos · ' +
      counts.tv.toLocaleString('pt-BR') + ' TV · ' +
      counts.movies.toLocaleString('pt-BR') + ' Filmes/Cursos · ' +
      counts.series.toLocaleString('pt-BR') + ' Séries/Módulos · ' +
      showcase.groups.length + ' grupos em destaque' :
      'Conecte uma fonte para visualizar as estatísticas.';
    for (const flag of ['showContinue','showFavorites','showTv','showMovies','showSeries','hideEmpty','personalization','autoNext']) {
      const checkbox = $('admin-' + flag);
      if (checkbox) checkbox.checked = flag==='autoNext'?configRaw[flag]===true:configRaw[flag] !== false;
    }
    openDialog(adminDialog);
    void showTmdbStatus();
  });
  document.querySelectorAll('[data-close-dialog]').forEach(button => {
    button.addEventListener('click', () => closeDialog($(button.dataset.closeDialog)));
  });
  for (const dialog of [adminDialog]) {
    dialog?.addEventListener('click', event => {
      if (event.target === dialog) dialog.close();
    });
  }

  function settingsTitle(role) {
    if (role === 'movies' && !configRaw.moviesTitle &&
      showcase.groups.some(([group]) => /curso|aula|treinamento/i.test(group)) &&
      !showcase.groups.some(([group]) => /filme|movie|cinema/i.test(group))) return 'Cursos e aulas';
    if (role === 'series' && !configRaw.seriesTitle &&
      showcase.groups.some(([group]) => /m[oó]dulo|temporada/i.test(group)) &&
      !showcase.groups.some(([group]) => /s[eé]rie/i.test(group))) return 'Módulos e episódios';
    const title=config[role + 'Title'];
    return title==='Filmes para descobrir'?'Filmes em alta':title==='Séries para maratonar'?'Séries do momento':title;
  }

  function queryFor(item) {
    if (!item) return null;
    const role = classifyRole(item);
    const query=tmdbQueryForItem(item, role);
    return query&&daily.metadata.has(item)?{...query,tmdbId:daily.metadata.get(item).tmdbId}:query;
  }
  function classifyRole(item) {
    // A categoria já foi derivada da M3U; nunca confiar em uma imagem TMDB
    // para determinar qual URL será tocada.
    return classifyItem(item, config);
  }
  function keyForQuery(query) {
    return query ? [query.type, query.title.toLocaleLowerCase('pt-BR'), query.year || '', query.tmdbId || ''].join('|') : '';
  }
  function providerArtwork(item) {
    return safeImage(item?.logo) || seriesIndex.byItemId.get(item?.id)?.poster || '';
  }
  function cachedMetadata(item) {
    const query=queryFor(item);
    if(daily.metadata.has(item))return useCachedArtwork(daily.metadata.get(item),query?.type);
    return query?useCachedArtwork(tmdbResolved.get(keyForQuery(query))||null,query.type):null;
  }
  function artworkFor(item) {
    return item?catalogArtwork(providerArtwork(item),cachedMetadata(item),config.imageEngine,classifyRole(item)):'';
  }
  async function metadataFor(item, {preload=false} = {}) {
    if(daily.metadata.has(item))return cachedMetadata(item);
    const query = queryFor(item);
    if (!query || !metadataNeeded(config, 'details')) return null;
    const key = keyForQuery(query);
    if(tmdbResolved.has(key)){
      const hit=tmdbResolved.get(key);
      if(hit?.status==='matched'||preload||Date.now()<(tmdbRetryAfter.get(key)||0))return hit;
      tmdbResolved.delete(key);tmdbRetryAfter.delete(key);tmdbReadiness=null;
    }
    if (tmdbPending.has(key)) return tmdbPending.get(key);
    const local = await artworkMetadataCache.get(key);
    if(local?.status==='matched'){const data=useCachedArtwork(local,query.type);tmdbResolved.set(key,data);return data;}
    // Não consultar servidor sem chave/D1: evita uma sequência de erros 503.
    if (!tmdbReadiness) tmdbReadiness = tmdbConfigured();
    if (!await tmdbReadiness || config.imageEngine === 'playlist' && config.summaryEngine !== 'tmdb') {tmdbResolved.set(key,{status:'unavailable'});tmdbRetryAfter.set(key,Date.now()+30000);return null;}
    if (tmdbResolved.has(key)) return tmdbResolved.get(key);
    if (tmdbPending.has(key)) return tmdbPending.get(key);
    if (tmdbCalls >= MAX_TMDB_CALLS) return null;
    tmdbCalls++;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), preload?8000:35000);
    const promise = requestTmdb(query, fetch, controller.signal)
      .catch(() => null)
      .then(data => {
        tmdbResolved.set(key, data || {status:'unavailable'});
        if(!data)tmdbRetryAfter.set(key,Date.now()+30000);else tmdbRetryAfter.delete(key);
        if(data?.status==='matched')void artworkMetadataCache.put(key,data);
        return data;
      }).finally(() => {
        clearTimeout(timeout);
        tmdbPending.delete(key);
      });
    tmdbPending.set(key, promise);
    return promise;
  }
  const changedArtwork = new Set();
  const artworkObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    for (const entry of entries) if(entry.isIntersecting){
      artworkObserver.unobserve(entry.target);
      void autoArtRequest(getById(entry.target.dataset.details),{priority:true});
    }
  },{rootMargin:'120px'}) : null;
  function observeCurrentArtwork(){
    artworkObserver?.disconnect();
    for(const visual of document.querySelectorAll('.media-visual[data-details]')){
      if(artworkObserver)artworkObserver.observe(visual);
      else if(visual.getBoundingClientRect().top < innerHeight+120)void autoArtRequest(getById(visual.dataset.details));
    }
  }
  function scheduleArtworkRender(item) {
    changedArtwork.add(item);
    if(artworkRenderFrame!==null)return;
    artworkRenderFrame=requestAnimationFrame(()=>{
      artworkRenderFrame=null;
      for(const item of changedArtwork){
        const url=artworkFor(item);
        for(const visual of document.querySelectorAll('.media-visual[data-details="'+item.id+'"]')){
          visual.classList.remove('is-art-loading');
          if(!url)continue;
          let img=visual.querySelector('img');
          if(!img){
            img=document.createElement('img');img.alt='';img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';
            img.addEventListener('error',()=>{const fallback=providerArtwork(item);if(fallback&&img.src!==fallback){img.src=fallback;return;}img.remove();});
            visual.prepend(img);
          }
          if(img.getAttribute('src')!==url)img.src=url;
        }
        if(item===heroItem&&!browseRole)renderHero();
      }
      changedArtwork.clear();
    });
  }
  function pumpTmdbQueue() {
    while (tmdbInFlight < MAX_SIMULTANEOUS_TMDB && tmdbQueue.length) {
      const { item, epoch, resolve } = tmdbQueue.shift();
      if (epoch !== tmdbEpoch) {resolve?.(null);continue;}
      tmdbInFlight++;
      void metadataFor(item,{preload:true}).then(data => {
        if(epoch!==tmdbEpoch)return null;
        const index=Number(String(item.id||'').slice(1));
        if(items[index]===item)scheduleArtworkRender(item);
        return data;
      }).catch(()=>null).then(resolve).finally(()=>{tmdbInFlight--;pumpTmdbQueue()});
    }
  }
  function autoArtRequest(item,{priority=false}={}) {
    if(daily.metadata.has(item))return Promise.resolve(daily.metadata.get(item));
    if(!item)return Promise.resolve(null);
    const role=classifyRole(item);
    if(role==='tv'||config.imageEngine==='playlist')return Promise.resolve(null);
    const query=queryFor(item);if(!query)return Promise.resolve(null);
    const key=keyForQuery(query);
    if(tmdbResolved.has(key))return Promise.resolve(tmdbResolved.get(key));
    if(preparation.has(key)){
      if(priority){const index=tmdbQueue.findIndex(task=>keyForQuery(queryFor(task.item))===key);if(index>0)tmdbQueue.unshift(...tmdbQueue.splice(index,1));}
      return preparation.get(key);
    }
    if(autoEnriched>=MAX_AUTO_ENRICH)return Promise.resolve(null);
    tmdbQueued.add(key);autoEnriched++;
    let resolve;const promise=new Promise(done=>{resolve=done});preparation.set(key,promise);
    const task={item,epoch:tmdbEpoch,resolve};
    if(priority){const index=tmdbQueue.findIndex(task=>!task.priority);task.priority=true;if(index<0)tmdbQueue.push(task);else tmdbQueue.splice(index,0,task);}else tmdbQueue.push(task);
    pumpTmdbQueue();return promise;
  }
  function itemFromKey(key) { return showcase.matches.get(key); }
  function savedKeys() { return [...new Set([...favorites, ...recent].map(x => x.key))]; }
  function rebuild() {
    showcase = buildShowcase(items, config, savedKeys());
    seriesIndex=buildSeriesIndex(showcase.catalogs.series);
    resolveDaily();
    tvIndex=groupTvEntries(showcase.catalogs.tv);
    tvExperience.setGroups(tvIndex.groups);
    const rules=JSON.stringify([config.tvKeywords,config.moviesKeywords,config.seriesKeywords]);
    if(relationSource!==items||relationRules!==rules){
      movieRelations=null;seriesRelations=null;relationSource=items;relationRules=rules;
    }
    tvCategorySource=null;tvCategoryCache=null;
    recommendationMap = recommendationIndex(items);
    updateRecommendations();
    pinnedItem = config.heroMode === 'pinned' && config.pinnedName
      ? items.find(item => item.name === config.pinnedName || titleForDisplay(item) === config.pinnedName) || null : null;
    if(pinnedItem&&classifyRole(pinnedItem)==='tv'&&!tvExperience.allChannels.some(item=>tvIndex.byItemId.get(item.id)===tvIndex.byItemId.get(pinnedItem.id)))pinnedItem=null;
  }

  // Catálogos completos em páginas: usa referências do mesmo índice do showcase
  // (zero novo parsing e só 48 elementos DOM por página).
  function updateRecommendations() {
    const seeds = [...recent, ...favorites].map(row => itemFromKey(row.key)).filter(Boolean).slice(0,5);
    recommendations = recommend(recommendationMap, seeds, {
      watched: new Set([...watched,...recent.map(row => row.key)]), enabled: configRaw.personalization !== false
    });
  }
  function browseSource(role) {
    if (role === 'favorites') return favorites.map(entry => itemFromKey(entry.key)).filter(Boolean);
    if(role==='series')return seriesIndex.representatives;
    if(role==='tv')return tvExperience.channels();
    return showcase.catalogs?.[role] || [];
  }
  let sectionTransitionTimer;
  let sectionMinimumDone=true;
  function finishSectionTransition(){if(sectionMinimumDone)sectionTransition.hidden=true;}
  const sectionTransition = document.createElement('div');
  sectionTransition.className = 'lux-section-loading';
  sectionTransition.hidden = true;
  sectionTransition.setAttribute('role', 'status');
  sectionTransition.setAttribute('aria-live', 'polite');
  document.body.append(sectionTransition);
  function animateSection(role) {
    clearTimeout(sectionTransitionTimer);
    sectionTransition.textContent = {movies:'Luz, câmera… filmes!',series:'Só mais um episódio…',tv:'Entrando no ar…',favorites:'Seus favoritos, bem aqui.'}[role] || 'De volta ao seu Lux…';
    sectionMinimumDone=false;
    sectionTransition.hidden = false;
    sectionTransition.classList.remove('is-animating');
    requestAnimationFrame(() => sectionTransition.classList.add('is-animating'));
    sectionTransitionTimer = setTimeout(() => { sectionMinimumDone=true;finishSectionTransition(); }, 400);
  }
  function activateBrowse(nextRole, options = {}) {
    if (!browseRoot) return;
    const valid = ['tv', 'movies', 'series', 'favorites'].includes(nextRole) ? nextRole : null;
    if (valid !== browseRole) {
      if (options.push || options.scroll === false && items.length) animateSection(valid);
      browseSearch = '';
      browseGroup = '';
      tvCategory = '';browseYear=browseGenre=browseLanguage='';browseSort='source';facetSource=null;if(sortSelect)sortSelect.value='source';
      browsePage = 1;
      browseLastGroupSource = null;
      browseLastGroupRole = null;
      if (navSearch) navSearch.value = '';
    }
    browseRole = valid;
    homeTvGuide.show(!valid&&configRaw.showTv!==false);
    heroSlides.setActive(!valid);
    tvExperience.show(valid==='tv');
    const path = valid === 'tv' ? '#destaques-tv' : valid === 'movies' ? '#destaques-filmes'
      : valid === 'series' ? '#destaques-series' : valid === 'favorites' ? '#minha-lista' : '#inicio';
    if (options.push && window.location.hash !== path) {
      history.pushState(null, '', path);
    }
    browseRoot.hidden = !valid;
    document.querySelector('.cinema-shell')?.classList.toggle('is-browsing', Boolean(valid));
    navLinks.forEach(link => {
      const selected = link.getAttribute('href') === path;
      link.classList.toggle('is-active', selected);
      if (selected) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    if (valid) renderBrowse();
    else {observeCurrentArtwork();if(heroItem)void autoArtRequest(heroItem,{priority:true});}
    if (options.scroll !== false) window.scrollTo(0, 0);
  }
  function renderBrowse() {
    browseObserver?.disconnect();
    if(!browseRole||!browseGrid)return;
    if(tvCategorySelect){
      tvCategorySelect.parentElement.hidden=browseRole!=='tv';
      if(browseRole==='tv'&&tvCategorySource!==tvIndex.groups){
        tvCategorySource=tvIndex.groups;
        const counts=new Map();
        for(const channel of tvIndex.groups)counts.set(channel.category,(counts.get(channel.category)||0)+1);
        const all=document.createElement('option');all.value='';all.textContent='Todas as categorias';
        const options=[all];
        for(const [name,label] of Object.entries(TV_CATEGORY_LABELS)){
          if(!counts.get(name))continue;
          const option=document.createElement('option');option.value=name;
          option.textContent=label+' ('+counts.get(name).toLocaleString('pt-BR')+')';options.push(option);
        }
        tvCategorySelect.replaceChildren(...options);
        tvCategorySelect.value=tvCategory;
      }
    }
    const source = browseSource(browseRole);
    if(facetSource!==source){
      facetSource=source;const facets=browseFacets(source);
      if(browseYear&&!facets.years.map(String).includes(browseYear))browseYear='';
      if(browseGenre&&!facets.genres.includes(browseGenre))browseGenre='';
      if(browseLanguage&&!facets.languages.includes(browseLanguage))browseLanguage='';
      for(const [select,values,label,selected,format] of [[yearSelect,facets.years,'Todos os anos',browseYear,String],[genreSelect,facets.genres,'Todos os gêneros',browseGenre,genreLabel],[languageSelect,facets.languages,'Todos',browseLanguage,String]]){
        if(!select)continue;const all=document.createElement('option');all.value='';all.textContent=label;
        select.replaceChildren(all,...values.map(value=>{const option=document.createElement('option');option.value=String(value);option.textContent=format(value);return option}));select.value=selected;
      }
    }

    const title = browseRole === 'tv' ? (tvExperience.browseTitle || (configRaw.tvTitle ? settingsTitle('tv') : 'Ao vivo'))
      : browseRole === 'movies' ? (configRaw.moviesTitle ? settingsTitle('movies') : 'Filmes')
      : browseRole === 'series' ? (configRaw.seriesTitle ? settingsTitle('series') : 'Séries')
      : config.favoritesTitle;
    $('browse-title').textContent = title;
    browseGrid.dataset.role = browseRole;

    // O filtro de grupos muda só quando a categoria/índice muda.
    if (browseGroupSelect && (browseLastGroupRole !== browseRole || browseLastGroupSource !== source)) {
      browseLastGroupRole = browseRole;
      browseLastGroupSource = source;
      const all = document.createElement('option');
      all.value = '';
      all.textContent = 'Todos os grupos';
      const options = [all];
      if (browseRole !== 'favorites') {
        for (const [group, count] of browseGroups(source)) {
          const option = document.createElement('option');
          option.value = group;
          option.textContent = group + ' (' + count.toLocaleString('pt-BR') + ')';
          options.push(option);
        }
      }
      browseGroupSelect.replaceChildren(...options);
      browseGroupSelect.value = browseGroup;
      browseGroupSelect.parentElement.hidden = browseRole === 'favorites';
    }
    const listKey=JSON.stringify([catalogueEpoch,browseRole,browseSearch,browseGroup,browseRole==='tv'?tvExperience.filterKey:tvCategory,browseYear,browseGenre,browseLanguage,browseSort]);
    if(listKey!==loadedKey||browsePage===1){loadedPages.clear();loadedKey=listKey;}
    const requestKey = [catalogueEpoch,browseRole,browseSearch,browsePage,browseGroup,browseYear,browseGenre,browseLanguage,browseSort].join('|');
    if(browseRole==='movies' && browseSearch && !browseGroup && !browseYear && !browseGenre && !browseLanguage && browseSort==='source' && requestedKey!==requestKey){
      requestedKey=requestKey;
      void searchCatalog(browseSearch,browsePage,items).then(result=>{
        if(requestedKey!==requestKey)return;
        remotePage=result;remoteKey=requestKey;renderBrowse();
      });
    }
    const usesRemote=browseRole==='movies'&&browseSearch&&!browseGroup&&!browseYear&&!browseGenre&&!browseLanguage&&browseSort==='source';
    if(usesRemote&&remoteKey!==requestKey){loadingMore=true;if(browseStatus)browseStatus.textContent='Carregando mais títulos…';return;}
    const page = remoteKey===requestKey && remotePage ? remotePage : browsePageData(source, {
      page: browsePage, query: browseSearch, group: browseGroup,year:browseYear,genre:browseGenre,language:browseLanguage,sort:browseSort
    });
    browsePage = page.page;
    const appendBatch=loadedPages.size>0&&!loadedPages.has(page.page);
    loadedPages.set(page.page,page.entries);
    const visibleEntries=[...loadedPages.entries()].sort((a,b)=>a[0]-b[0]).flatMap(([,entries])=>entries);
    hasMore=page.page<page.pageCount;loadingMore=false;
    const legacyPageLabel=$('browse-page-label');if(legacyPageLabel)legacyPageLabel.textContent=page.total.toLocaleString('pt-BR')+' títulos';
    if(browseMore){browseMore.hidden=!hasMore;browseMore.disabled=false;}
    if(browseStatus)browseStatus.textContent=hasMore?'Role para carregar mais':page.total?'Você chegou ao fim do catálogo.':'';
    const noun=browseRole==='tv'?'canais':'títulos';
    $('browse-filter-label').textContent = browseSearch || browseGroup || browseYear || browseGenre || browseLanguage
      ? page.total.toLocaleString('pt-BR') + ' '+noun+' encontrados'
      : source.length.toLocaleString('pt-BR') + ' '+noun+' disponíveis';
    $('browse-foot-count').textContent=visibleEntries.length.toLocaleString('pt-BR')+' de '+page.total.toLocaleString('pt-BR')+' '+noun;
    if (!page.entries.length) {
      const empty = document.createElement('div');
      empty.className = 'browse-empty';
      appendText(empty, 'strong', '', items.length ? 'Nenhum título encontrado.' : 'Sua biblioteca começa aqui.');
      appendText(empty, 'span', '', items.length ? 'Experimente outra busca ou grupo.' : 'Conecte sua playlist para explorar os títulos.');
      if (!items.length) {
        const button = appendText(empty, 'button', '', '＋ Conectar fonte');
        button.type = 'button';
        button.dataset.browseConnect = 'true';
      }
      browseGrid.replaceChildren(empty);
      finishSectionTransition();
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const item of appendBatch?page.entries:visibleEntries) {
      const card = createCard(item, browseRole);
      const visual = card.querySelector('.media-visual');
      if (visual) {
        const badges = appendText(visual, 'span', 'browse-badges', '');
        const badge = appendText(badges, 'span', 'browse-badge',
          browseRole === 'tv' ? 'AO VIVO' : browseRole === 'movies' ? 'FILME' :
          browseRole === 'series' ? 'SÉRIE' : 'MINHA LISTA');
        badge.setAttribute('aria-hidden', 'true');
        for (const tag of (item.catalogTags || []).filter(tag => tag === 'Dublado' || tag === 'Legendado')) {
          appendText(badges, 'span', 'browse-badge browse-audio-badge', tag);
        }
      }
      fragment.append(card);
    }
    if(appendBatch)browseGrid.append(fragment);else browseGrid.replaceChildren(fragment);
    observeCurrentArtwork();
    if(hasMore&&browseMore)browseObserver?.observe(browseMore);
  }

  tvCategorySelect?.addEventListener('change',()=>{
    tvCategory=tvCategorySelect.value;browseGroup='';browsePage=1;
    browseLastGroupSource=null;renderBrowse();
  });
  for(const select of [yearSelect,genreSelect,languageSelect,sortSelect])select?.addEventListener('change',()=>{
    browseYear=yearSelect?.value||'';browseGenre=genreSelect?.value||'';browseLanguage=languageSelect?.value||'';browseSort=sortSelect.value;browsePage=1;renderBrowse();
  });
  browseGroupSelect?.addEventListener('change', () => {
    browseGroup = browseGroupSelect.value;
    browsePage = 1;
    renderBrowse();
  });
  browseRoot?.addEventListener('click', event => {
    if (event.target.closest('[data-browse-connect]')) { openDrawer(); return; }
    const fav = event.target.closest('[data-favorite]');
    if (fav) {
      const item = getById(fav.dataset.favorite);
      if (item) toggleFavorite(item);
      return;
    }
    const details = event.target.closest('[data-details]');
    if (details) {
      const item = getById(details.dataset.details);
      if (item) showDetails(item);
    }
  });
  $('browse-top')?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

  function createCard(item, category, saved = null) {
    const cardTitle=(category==='series'||category==='destaques-series')
      ?seriesIndex.byItemId.get(item.id)?.title||titleForDisplay(item)
      :classifyRole(item)==='tv'
        ?tvIndex.byItemId.get(item.id)?.title||titleForDisplay(item)
        :titleForDisplay(item);
    const card = document.createElement('article');
    card.className = 'media-card';
    const visual = document.createElement('button');
    visual.type = 'button';
    visual.className = 'media-visual';
    visual.dataset.details = item.id;
    visual.setAttribute('aria-label', 'Ver detalhes de ' + cardTitle);
    const image = artworkFor(item);
    if(!image&&config.imageEngine!=='playlist'&&classifyRole(item)!=='tv'&&!cachedMetadata(item))visual.classList.add('is-art-loading');
    if (image) {
      const img = document.createElement('img');
      img.src = image;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => {
        const reserve=providerArtwork(item);
        if(reserve && img.src!==reserve){img.src=reserve;return;}
        img.remove();
      });
      visual.append(img);
    }
    const monogram = document.createElement('span');
    monogram.className = 'media-monogram';
    monogram.textContent = (cardTitle || 'L').slice(0, 1).toUpperCase();
    visual.append(monogram);
    setIcon(appendText(visual, 'span', 'media-play-glyph', ''),'play',true);
    if (saved && shouldResume(saved.position, saved.duration)) {
      const progress = document.createElement('span');
      progress.className = 'media-progress';
      const bar = document.createElement('span');
      bar.style.width = Math.min(100, saved.position / saved.duration * 100) + '%';
      progress.append(bar);
      visual.append(progress);
    }
    card.append(visual);
    if (category === 'continue') {
      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.className = 'media-remove-history';
      removeButton.dataset.removeHistory = item.id;
      removeButton.title = 'Remover do histórico';
      removeButton.setAttribute('aria-label', 'Remover ' + cardTitle + ' de Continuar assistindo');
      setIcon(removeButton, 'trash-2');
      card.append(removeButton);
    }
    const info = document.createElement('div');
    info.className = 'media-info';
    const labels = document.createElement('div');
    labels.className = 'media-labels';
    appendText(labels, 'span', 'media-title', cardTitle);
    const heart = document.createElement('button');
    heart.type = 'button';
    heart.className = 'media-favorite';
    heart.dataset.favorite = item.id;
    const isFavorite = favorites.some(x => x.key === itemKey(item));
    setIconLabel(heart,isFavorite?'check':'plus',isFavorite?'Na minha lista':'Minha lista');
    heart.title = isFavorite ? 'Remover da minha lista' : 'Adicionar à minha lista';
    heart.setAttribute('aria-label', heart.title);
    heart.setAttribute('aria-pressed',String(isFavorite));
    info.append(labels, heart);
    if (item.catalogYear) appendText(labels, 'span', 'media-group', String(item.catalogYear));
    const tags=(item.catalogTags||[]).filter(tag=>tag!=='Dublado' && tag!=='Legendado').slice(0,3);
    if(tags.length){
      const strip=appendText(info,'div','lux-tag-strip','');
      for(const tag of tags){
        const badge=appendText(strip,'span','lux-media-tag',tag),color=tagColor(tag);
        badge.style.color=color.solid;
        badge.style.background=color.soft;
        badge.style.borderColor=color.solid;
      }
    }
    if(classifyRole(item)==='tv'){
      const group=tvIndex.byItemId.get(item.id);
      if(group?.variantCount>1)appendText(info,'span','lux-tv-variant-count',
        group.variantCount+' fontes disponíveis');
    }
    card.append(info);
    return card;
  }

  function createRail(id, title, entries, caption, savedMap = new Map()) {
    const section = document.createElement('section');
    section.className = 'content-rail';
    section.id = id;
    if (id === 'destaques-tv') section.dataset.rail = 'tv';
    const header = document.createElement('div');
    header.className = 'rail-heading';
    const left = document.createElement('div');
    if(caption)appendText(left, 'span', 'rail-eyebrow', caption);
    appendText(left, 'h2', 'rail-title', title);
    header.append(left);
    if (entries.length > 4) {
      const hint = appendText(header, 'span', 'rail-hint', 'DESLIZE PARA EXPLORAR →');
      hint.setAttribute('aria-hidden', 'true');
    }
    section.append(header);
    if (!entries.length) {
      const empty = document.createElement('div');
      empty.className = 'rail-empty';
      empty.textContent = items.length ?
        (id === 'continue' ? 'Comece a assistir para aparecer aqui.' :
        id === 'minha-lista' ? 'Toque no coração de um título para salvá-lo aqui.' :
        'Nenhum título encontrado nesta categoria. Personalize os grupos no painel de admin.') :
        'Conecte uma fonte para preencher esta seleção automaticamente.';
      section.append(empty);
    } else {
      const track = document.createElement('div');
      track.className = 'rail-track';
      track.setAttribute('role', 'list');
      for (const item of entries.slice(0, 16)) {
        const card = createCard(item, id, savedMap.get(itemKey(item)));
        card.setAttribute('role', 'listitem');
        track.append(card);
      }
      section.append(track);
    }
    return section;
  }

  $('hero-details')?.addEventListener('click',()=>showDetails(heroItem));
  function renderHero() {
    const ordered = config.heroMode === 'tv' ? ['tv','movies','series'] :
      config.heroMode === 'series' ? ['series','movies','tv'] : ['movies','series','tv'];
    const dailyPool=config.heroMode==='tv'?[]:config.heroMode==='series'?daily.series:[...daily.movies,...daily.series];
    const fallbackPool=ordered.flatMap(role=>(role==='tv'?tvExperience.allChannels:role==='series'?seriesIndex.representatives:showcase.rails.movies).slice(0,7)).slice(0,14);
    heroItem=heroSlides.setItems(pinnedItem?[pinnedItem]:dailyPool.length?dailyPool:fallbackPool);
    const title = $('hero-title');
    const heroTitle=heroItem?(daily.metadata.get(heroItem)?.title||seriesIndex.byItemId.get(heroItem.id)?.title||titleForDisplay(heroItem)):config.heroTitle;
    title.textContent=heroTitle;
    title.dataset.titleLength=Array.from(heroTitle).length>25?'long':'regular';
    $('hero-subtitle').textContent = heroItem ?
      (heroItem.group || 'Da sua biblioteca') + ' · ' + config.heroSubtitle : config.heroSubtitle;
    $('hero-category').textContent = heroItem ? (daily.metadata.has(heroItem)?highlightsLabel()+' · NA SUA BIBLIOTECA':'SELECIONADO PARA VOCÊ') : 'BEM-VINDO AO SEU UNIVERSO';
    // O hero mantém o cenário cinematográfico; logos pequenos ficam em um cartão próprio.
    const poster = $('hero-poster');
    const data = cachedMetadata(heroItem);
    const enriched = data?.status === 'matched' && config.imageEngine !== 'playlist';
    const richKey=data?.tmdbId?queryFor(heroItem)?.type+':'+data.tmdbId:'';
    const rich=richCache.get(richKey);
    const description=rich?.overview||data?.overview;
    if(description){$('hero-subtitle').textContent=description;$('hero-subtitle').classList.add('hero-overview');}
    else $('hero-subtitle').classList.remove('hero-overview');
    $('hero-subtitle').hidden=Boolean(heroItem);
    const facts=$('hero-facts');if(facts){const values=rich?detailFacts(rich):data?[data.year,...(data.genres||[]),data.rating?'★ '+data.rating:null].filter(Boolean):[];facts.replaceChildren();const plain=document.createElement('span');plain.className='hero-facts-desktop';plain.textContent=values.join(' · ');facts.append(plain);const mobile=document.createElement('span');mobile.className='hero-facts-mobile';renderFactBadges(mobile,values);facts.append(mobile);facts.hidden=!values.length;}
    const tagline=$('hero-tagline');if(tagline){const phrase=String(rich?.tagline||'').trim();tagline.textContent=phrase?'“'+phrase.replace(/^[“\"]|[”\"]$/g,'')+'”':'';tagline.hidden=!phrase;}
    if(config.summaryEngine!=='off'&&data?.status==='matched'&&!richCache.has(richKey)&&!richPending.has(richKey)){
      const selected=heroItem;void extendedMetadata(data,selected).then(result=>{if(result&&heroItem===selected)renderHero()});
    }
    if($('hero-details'))$('hero-details').hidden=!heroItem;
    const backdrop = safeImage(config.heroBackdrop);
    const heroArt = $('hero-art');
    // Logos de canal são pequenas e quadradas; nunca esticá-las como hero panorâmico.
    // Somente backdrop TMDB confirmado ou imagem panorâmica explicitamente escolhida.
    if (heroArt) {
      heroArt.src = backdrop ||
        (enriched && data.backdrop ? data.backdrop : '') || '/assets/login-scene.png';
      heroArt.referrerPolicy = 'no-referrer';
    }
    if (poster) {
      poster.src = artworkFor(heroItem) || '/assets/lux-icon.png';
      poster.referrerPolicy = 'no-referrer';
    }
    $('hero-play').hidden = !heroItem;
    $('hero-add').hidden = !heroItem;
    $('hero-connect').hidden = !!heroItem;
    setIconLabel($('hero-add'),heroItem && favorites.some(x => x.key === itemKey(heroItem))?'heart':'plus',heroItem && favorites.some(x => x.key === itemKey(heroItem))?'Na minha lista':'Minha lista',Boolean(heroItem && favorites.some(x => x.key === itemKey(heroItem))));
  }

  function render() {
    homeTvGuide.setChannels(tvExperience.allChannels);homeTvGuide.show(!browseRole&&configRaw.showTv!==false);
    renderHero();
    const availableRecent = recent.map(x => [itemFromKey(x.key), x]).filter(([item]) => !!item);
    const availableFav = favorites.map(x => [itemFromKey(x.key), x]).filter(([item]) => !!item);
    const recentMap = new Map(availableRecent.map(([item, saved]) => [itemKey(item), saved]));
    const dailyPublished=Boolean(dailySelection);
    const movieHighlights=dailyPublished?daily.movies:showcase.rails.movies;
    const seriesHighlights=dailyPublished?daily.series:seriesIndex.representatives.slice(0,16);
    const rails = {
      continue: { enabled: 'showContinue', list: availableRecent.map(([item]) => item), draw: () =>
        createRail('continue', config.continueTitle, availableRecent.map(([item]) => item), 'RETOME DE ONDE PAROU', recentMap) },
      favorites: { enabled: 'showFavorites', list: availableFav.map(([item]) => item), draw: () =>
        createRail('minha-lista', config.favoritesTitle, availableFav.map(([item]) => item), 'SUA SELEÇÃO') },
      tv: { enabled: 'showTv', list: tvExperience.allChannels, draw: () => homeTvGuide.element },
      movies: { enabled: 'showMovies', list: movieHighlights, draw: () =>
        createRail('destaques-filmes', settingsTitle('movies'), movieHighlights, '') },
      series: { enabled: 'showSeries', list: seriesHighlights, draw: () =>
        createRail('destaques-series', settingsTitle('series'), seriesHighlights, '') }
    };
    const order = config.railOrder === 'favorites' ? ['favorites','continue','tv','movies','series']
      : config.railOrder === 'discovery' ? ['tv','movies','series','continue','favorites']
      : ['continue','favorites','tv','movies','series'];
    const visible = order.filter(key =>
      configRaw[rails[key].enabled] !== false &&
      (configRaw.hideEmpty === false || !items.length || rails[key].list.length));
    railsRoot.replaceChildren(...visible.map(key => rails[key].draw()));
    const lastTv=availableRecent.find(([item])=>classifyRole(item)==='tv')?.[0];
    if(lastTv){
      const last=document.createElement('button');last.type='button';last.className='lux-last-channel';
      setIconLabel(last,'arrow-left','Voltar ao último canal · '+titleForDisplay(lastTv));
      last.addEventListener('click',()=>start(lastTv));railsRoot.prepend(last);
    }

    if (recommendations.length) railsRoot.append(createRail('recommendations', 'Para você',
      recommendations.map(row => row.item), 'Porque você assistiu ou salvou ' + recommendations[0].reason));
    document.querySelector('.cinema-shell')?.classList.toggle('is-compact', config.density === 'compact');
    setIconLabel($('nav-movies'),'film',configRaw.moviesTitle ? settingsTitle('movies') : 'Filmes');
    setIconLabel($('nav-series'),'layers',configRaw.seriesTitle ? settingsTitle('series') : 'Séries');
    observeCurrentArtwork();
    if(!browseRole&&heroItem&&metadataNeeded(config,'auto'))void autoArtRequest(heroItem,{priority:true});
    const boot=document.getElementById('lux-boot');if(boot&&items.length){let count=document.getElementById('lux-boot-count');if(!count){count=document.createElement('span');count.id='lux-boot-count';count.className='lux-boot-status';boot.append(count);}count.textContent=items.length.toLocaleString('pt-BR')+' títulos na sua biblioteca';}
    $('catalog-total').textContent = items.length ? items.length.toLocaleString('pt-BR') + ' títulos na biblioteca' : 'Sua biblioteca, seu universo';
    if (browseRole) renderBrowse();
  }

  railsRoot.addEventListener('click', event => {
    const removeButton = event.target.closest('[data-remove-history]');
    if (removeButton) {
      event.preventDefault();
      event.stopPropagation();
      const item = getById(removeButton.dataset.removeHistory);
      if (item) requestHistoryRemoval(item, removeButton);
      return;
    }
    const fav = event.target.closest('[data-favorite]');
    if (fav) {
      const item = getById(fav.dataset.favorite);
      if (item) toggleFavorite(item);
      return;
    }
    const button = event.target.closest('[data-details]');
    if (button) {
      const item = getById(button.dataset.details);
      if (item) showDetails(item);
    }
  });
  function getById(id) {
    if (!/^c\d+$/.test(String(id))) return null;
    const item = items[Number(id.slice(1))];
    return item?.id === id ? item : null;
  }
  // VOD e TV ao vivo têm fluxos independentes de abertura.
  function showDetails(item) {
    heroSlides.pause();
    if(!item)return;
    const role=classifyRole(item);
    if(role==='movies'||role==='series')return showVodDetails(item,role);
    return showLiveDetails(item);
  }
  function showVodDetails(item,role) {
    const found=role==='series'?seriesIndex.byItemId.get(item.id):null;
    const metadata=cachedMetadata(item);
    fullDetails.open(item,{series:found,
      poster:artworkFor(item),
      fallbackPoster:providerArtwork(item),
      backdrop:metadata?.backdrop||''});
  }
  function showLiveDetails(item) {
    if(!detailsDialog)return;
    detailsItem=item;
    const variants=tvIndex.byItemId.get(item.id)?.variants||[];
    const picker=$('details-variants'),select=$('details-variant-select');
    if(picker&&select){
      picker.hidden=variants.length<2;select.replaceChildren();
      for(const variant of variants){
        const option=document.createElement('option');option.value=variant.item.id;
        option.textContent=variant.label+' · '+variant.item.name;select.append(option);
      }
      select.value=item.id;
    }
    $('details-title').textContent = tvIndex.byItemId.get(item.id)?.title||titleForDisplay(item);
    $('details-group').textContent = [item.normalizedGroup || item.group || 'Disponível na sua biblioteca',
      item.catalogYear].filter(Boolean).join(' · ');
    const tagRoot=$('details-tags');
    if(tagRoot){
      tagRoot.replaceChildren();
      for(const tag of (item.catalogTags||[]).filter(tag=>tag!=='Dublado').slice(0,12)){
        const badge=appendText(tagRoot,'span','lux-media-tag',tag),color=tagColor(tag);
        badge.style.color=color.solid;
        badge.style.background=color.soft;
        badge.style.borderColor=color.solid;
      }
    }
    $('details-kicker').textContent = 'LUX PLAYER · ' + (item.group || 'SUA BIBLIOTECA').slice(0, 62);
    const art = $('details-art');
    const logo = safeImage(item.logo);
    if (art) art.src = '/assets/login-scene.png';
    const detailPoster = $('details-poster');
    const detailPosterFallback = $('details-poster-fallback');
    if (detailPoster) { detailPoster.hidden = !logo; if (logo) detailPoster.src = logo; }
    if (detailPosterFallback) detailPosterFallback.hidden = !!logo;
    const info = $('details-meta');
    const overview = $('details-overview');
    const state = $('details-metadata-status');
    if (info) { info.hidden = true; info.textContent = ''; }
    if (overview) { overview.hidden = true; overview.textContent = ''; }
    if (state) state.textContent = '';
    setIconLabel($('details-favorite'),favorites.some(x => x.key === itemKey(item))?'heart':'plus',favorites.some(x => x.key === itemKey(item))?'Na minha lista':'Minha lista',Boolean(favorites.some(x => x.key === itemKey(item))));
    openDialog(detailsDialog);
    const needArt = config.imageEngine !== 'playlist';
    if (!needArt && config.summaryEngine !== 'tmdb') return;
    if (!queryFor(item)) return;
    if (state) state.textContent = 'Verificando metadados com segurança…';
    void metadataFor(item).then(async data => {
      // Evita exibir metadados de outro título se o modal foi trocado/fechado.
      if (detailsItem !== item || !detailsDialog.open) return;
      if (!data || data.status !== 'matched') {
        if (state) state.textContent = await tmdbReadiness === false
          ? 'TMDB indisponível: verifique a chave no painel de administração. Mantendo a capa da playlist.'
          : 'Nenhuma correspondência segura por título, ano ou ID. Mantendo a capa da playlist.';
        return;
      }
      if (art && needArt && data.backdrop) art.src = data.backdrop;
      if (detailPoster && needArt && data.poster) { detailPoster.src = data.poster; detailPoster.hidden = false; if (detailPosterFallback) detailPosterFallback.hidden = true; }
      if (config.summaryEngine === 'tmdb') {
        const label = [data.year, ...(data.genres || []), data.rating ? '★ ' + data.rating : null]
          .filter(Boolean).join('  ·  ');
        if (info && label) { info.textContent = label; info.hidden = false; }
        if (overview && data.overview) { overview.textContent = data.overview; overview.hidden = false; }
      }
      if (state) state.textContent = '';
    }).catch(() => {
      if (detailsItem === item && state) state.textContent = 'Metadados indisponíveis. Exibindo dados da playlist.';
    });
  }
  $('details-close')?.addEventListener('click', () => closeDialog(detailsDialog));
  detailsDialog?.addEventListener('click', event => { if (event.target === detailsDialog) closeDialog(detailsDialog); });
  $('details-play')?.addEventListener('click',()=>{
    const item=detailsItem,variants=item?tvIndex.byItemId.get(item.id)?.variants:null;
    const selectedId=$('details-variant-select')?.value;
    const selected=variants?.find(row=>row.item.id===selectedId)?.item||item;
    closeDialog(detailsDialog);start(selected);
  });
  $('details-favorite')?.addEventListener('click', () => {
    if (!detailsItem) return;
    toggleFavorite(detailsItem);
    setIconLabel($('details-favorite'),favorites.some(x => x.key === itemKey(detailsItem))?'heart':'plus',favorites.some(x => x.key === itemKey(detailsItem))?'Na minha lista':'Minha lista',Boolean(favorites.some(x => x.key === itemKey(detailsItem))));
  });
  function start(item) {
    if (!item) return;
    heroSlides.pause();
    continuation.cancel();returnButton.hidden=!fullDetails.canResume();
    void play(item);
  }
  $('hero-play')?.addEventListener('click', () => start(heroItem));
  $('hero-add')?.addEventListener('click', () => heroItem && toggleFavorite(heroItem));

  async function markWatched(item) {
    const key=itemKey(item),before=new Set(watched);
    if(watched.has(key))watched.delete(key);else watched.add(key);
    try{await write('watched',[...watched]);updateRecommendations();render();}
    catch(error){watched=before;flash(error.message,true);}
  }
  async function toggleFavorite(item) {
    const restoreFocus = document.activeElement?.matches('.media-favorite')
      && document.activeElement.dataset.favorite === item.id;
    const before = favorites;
    const key = itemKey(item);
    if (favorites.some(x => x.key === key)) {
      favorites = favorites.filter(x => x.key !== key);
      if (!recent.some(entry => entry.key === key)) showcase.matches.delete(key);
    } else {
      favorites.unshift(record(item));
      // Favoritar não requer reclassificar os 262 mil registros.
      showcase.matches.set(key, item);
    }
    favorites = favorites.slice(0, 60);
    try { await write('favorites', favorites); }
    catch (error) { favorites = before; rebuild(); flash(error.message, true); }
    updateRecommendations();
    render();
    if (restoreFocus) {
      const buttons = (browseRoot && !browseRoot.hidden ? browseRoot : railsRoot).querySelectorAll('.media-favorite');
      [...buttons].find(button => button.dataset.favorite === item.id)?.focus({preventScroll:true});
    }
  }
  function remember(item, position = 0, duration = 0) {
    if (!item) return;
    const key = itemKey(item);
    if (key === dismissedDuringPlayback) return;
    const previous = recent.find(x => x.key === key);
    const value = record(item, position || previous?.position || 0, duration || previous?.duration || 0);
    recent = [value, ...recent.filter(x => x.key !== key)].slice(0, 30);
    void write('recent', recent).catch(error => flash(error.message, true));
    // A atualização do histórico não reprocessa 260 mil entradas.
    showcase.matches.set(key, item);
    updateRecommendations();
  }

  $('admin-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const next = {};
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      next[key] = String($('admin-' + key)?.value || '').trim();
    }
    for (const key of ['showContinue','showFavorites','showTv','showMovies','showSeries','hideEmpty','personalization','autoNext']) {
      next[key] = Boolean($('admin-' + key)?.checked);
    }
    // Salvar deve realmente funcionar; em caso de storage bloqueado, não fingir sucesso.
    if (!await write('settings', next).catch(error => { flash(error.message, true); return false; })) {
      flash('Não foi possível sincronizar. Confira a conexão e recarregue antes de tentar novamente.', true);
      const status = $('admin-save-status');
      if (status) status.textContent = 'Falha ao salvar: armazenamento indisponível.';
      return;
    }
    const imageModeChanged = next.imageEngine !== configRaw.imageEngine ||
      next.summaryEngine !== configRaw.summaryEngine;
    continuation.cancel();configRaw = next;
    config = normalizeSettings(next);
    if (imageModeChanged) {
      tmdbCalls = 0;
      autoEnriched = 0;
      tmdbEpoch++;
      tmdbQueued.clear();
      for(const task of tmdbQueue.splice(0))task.resolve?.(null);
      preparation.clear();changedArtwork.clear();
      tmdbReadiness = null;
      tmdbResolved.clear();tmdbRetryAfter.clear();
    }
    rebuild();
    render();
    closeDialog(adminDialog);
    flash(guest?'✓ Personalização aplicada nesta página.':'✓ Personalização salva neste dispositivo. Sincronização em segundo plano.');
    const wantsTmdb = config.imageEngine !== 'playlist' || config.summaryEngine === 'tmdb';
    if (wantsTmdb) {
      void tmdbConfigured().then(ready => {
        flash(ready ?
          '✓ Personalização salva neste dispositivo. Capas serão carregadas conforme houver correspondências.' :
          '✓ Personalização salva neste dispositivo. Metadados estão indisponíveis no momento.',
          !ready);
      });
    }
  });
  $('admin-export')?.addEventListener('click', async () => {
    const button = $('admin-export');
    // Apenas preferências visuais; nunca inclui playlist, credenciais ou URLs de stream.
    try {
      await navigator.clipboard.writeText(JSON.stringify(configRaw, null, 2));
      if (button) setIconLabel(button,'check','Configuração copiada');
    } catch {
      if (button) button.textContent = 'Cópia indisponível';
    }
  });
  // Atalhos editoriais sem tocar em streams, catálogo ou segredos.
  // A escolha apenas preenche o formulário; alterações só valem após Salvar.
  const presets = {
    streaming: {
      tvTitle: 'Ao vivo agora', moviesTitle: 'Filmes para você',
      seriesTitle: 'Séries para maratonar',
      tvKeywords: 'TV, Canais, Esportes, Notícias',
      moviesKeywords: 'Filmes, Cinema, Lançamentos, VOD',
      seriesKeywords: 'Séries, Temporadas, Episódios'
    },
    courses: {
      tvTitle: 'Aulas ao vivo', moviesTitle: 'Cursos disponíveis',
      seriesTitle: 'Módulos e trilhas',
      tvKeywords: 'Lives, Ao vivo, Webinars',
      moviesKeywords: 'Cursos, Formação, Treinamento',
      seriesKeywords: 'Módulos, Aulas, Lições'
    },
    generic: {
      tvTitle: 'Assista agora', moviesTitle: 'Para descobrir',
      seriesTitle: 'Explore sua biblioteca',
      tvKeywords: '', moviesKeywords: '', seriesKeywords: ''
    }
  };
  document.querySelectorAll('[data-admin-preset]').forEach(button => {
    button.addEventListener('click', () => {
      const preset = presets[button.dataset.adminPreset];
      if (!preset) return;
      for (const [key, value] of Object.entries(preset)) {
        const field = $('admin-' + key);
        if (field) field.value = value;
      }
      document.querySelectorAll('[data-admin-preset]').forEach(other => {
        other.setAttribute('aria-pressed', String(other === button));
      });
      const message = $('admin-preset-status');
      if (message) message.textContent = 'Modelo preenchido. Clique em Salvar personalização para aplicar.';
    });
  });
  $('admin-reset')?.addEventListener('click', async () => {
    try { await write('settings', {}); } catch(error) { flash(error.message,true); return; }
    configRaw = {};
    config = normalizeSettings();

    rebuild();
    render();
    closeDialog(adminDialog);
  });

  render();
  // Links diretos /cinema/#destaques-filmes etc. também abrem a página completa.
  activateBrowse(browseRoleFromHash(location.hash), { scroll: false });
  return {
    tvVariants(entry){return tvIndex.byItemId.get(entry?.id)?.variants||[]},
    playbackTitle(entry){
      const group=seriesIndex.byItemId.get(entry?.id);
      const row=group?.episodes.find(value=>value.item===entry);
      return row?group.title+' · T'+row.season+':E'+row.number:
        (tvIndex.byItemId.get(entry?.id)?.title||entry?.displayName||entry?.name||'');
    },
    resumeDetails(){return fullDetails.resume()},
    backdropFor(entry){const value=cachedMetadata(entry);return safeImage(value?.backdrop||value?.poster||artworkFor(entry))},
    setItems(next) {
      quickGuide.select(null);continuation.cancel();
      // Descarta buscas automáticas pendentes da biblioteca anterior.
      tmdbEpoch++;
      for(const task of tmdbQueue.splice(0))task.resolve?.(null);
      preparation.clear();changedArtwork.clear();
      tmdbQueued.clear();
      autoEnriched = 0;
      catalogueEpoch++;searchCatalog=createCatalogSearch();requestedKey=remoteKey='';remotePage=null;
      items=next;
      // Uma biblioteca nova nunca herda filtros da fonte anterior, mesmo via cache.
      browseSearch=browseGroup=tvCategory=browseYear=browseGenre=browseLanguage='';
      browsePage=1;facetSource=null;browseLastGroupSource=null;
      if(navSearch)navSearch.value='';
      active=null;rebuild();
      render();
      // O formulário original permanece na gaveta; só fecha ao importar com sucesso.
      closeDrawer();
    },
    clear() {
      tmdbEpoch++;
      for(const task of tmdbQueue.splice(0))task.resolve?.(null);
      preparation.clear();changedArtwork.clear();
      tmdbQueued.clear();
      autoEnriched = 0;
      quickGuide.select(null);continuation.cancel();returnButton.hidden=true;
      items=[];seriesIndex=buildSeriesIndex([]);tvIndex=groupTvEntries([]);
      active = null;
      rebuild();
      render();
    },
    playbackEpisodes(){
      const group=seriesIndex.byItemId.get(active?.id);
      if(!group)return null;
      const episodes=group.uniqueEpisodes||group.episodes,current=episodes.find(ep=>ep.item.id===active.id||ep.variants?.some(entry=>entry.id===active.id));
      return {title:group.title,current:current?.item.id||active.id,entries:episodes.map(ep=>({id:ep.item.id,season:ep.season,number:ep.number}))};
    },
    playEpisode(id){const group=seriesIndex.byItemId.get(active?.id);const next=group?.episodes.find(ep=>ep.item.id===id);if(next)start(next.item);},
    onSelect(item) { dismissedDuringPlayback = null;quickGuide.select(classifyRole(item)==='tv'?item:null);continuation.cancel();returnButton.hidden=!fullDetails.canResume();active = item; },
    onPlaying(item) {
      if (!item) return;
      active = item;
      remember(item);
      render();
    },
    onProgress(item, position, duration) {
      if (!item || active !== item || !shouldResume(position, duration)) return;
      if (Date.now() - lastProgress < 10000) return;
      lastProgress = Date.now();
      remember(item, position, duration);
    },
    async onPlaybackExit(item,position,duration){
      if(item&&active===item&&shouldResume(position,duration))remember(item,position,duration);
      try{await personal.flush?.();}catch{/* Durable outbox keeps pending changes. */}
    },
    onEnded(item) {
      if (!item) return;
      watched.add(itemKey(item));
      void write('watched',[...watched]).catch(error=>flash(error.message,true));
      recent = recent.filter(x => x.key !== itemKey(item));
      void write('recent', recent).catch(error => flash(error.message, true));
      updateRecommendations();
      render();
      const group=seriesIndex.byItemId.get(item.id);
      const next=group?nextEpisode(seriesIndex,item):null;
      if(next)continuation.show(next,configRaw.autoNext===true);
      else if(classifyRole(item)!=='tv'){
        const enabled=configRaw.personalization!==false;
        continuation.showRecommendations(afterWatchRecommendations(recommendationMap,item,seriesIndex,{watched,enabled}),{series:Boolean(group),enabled});
      }
    },
    resumePosition(item) {
      const value = recent.find(x => x.key === itemKey(item));
      return value && shouldResume(value.position, value.duration) ? value.position : 0;
    }
  };
}

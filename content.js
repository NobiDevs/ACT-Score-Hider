(function() {
    'use strict';

    let cachedAudioEnabled = true;
    let cachedConfettiEnabled = true;
    let cachedPersistenceEnabled = true;
    let cachedSoundThresholds = [];
    let cachedConfettiThresholds = [];
    const audioPlayer = new Audio();

    function loadAndCacheSettings() {
        const defaultSoundThresholds = [{
                min: 34,
                max: 36,
                sound: 'audio/Victory.mp3'
            },
            {
                min: 27,
                max: 33,
                sound: 'audio/Success_Trumpet.mp3'
            },
            {
                min: 20,
                max: 26,
                sound: 'audio/Disappointed_Spongebob.mp3'
            },
            {
                min: 1,
                max: 19,
                sound: 'audio/Boom.mp3'
            }
        ];
        const defaultConfettiThresholds = [{
                min: 34,
                max: 36,
                amount: 'high'
            },
            {
                min: 27,
                max: 33,
                amount: 'medium'
            },
            {
                min: 20,
                max: 26,
                amount: 'low'
            }
        ];
        chrome.storage.local.get(['audioEnabled', 'confettiEnabled', 'persistenceEnabled', 'soundThresholds', 'confettiThresholds'], (data) => {
            if (data.audioEnabled !== undefined) cachedAudioEnabled = data.audioEnabled;
            if (data.confettiEnabled !== undefined) cachedConfettiEnabled = data.confettiEnabled;
            if (data.persistenceEnabled !== undefined) cachedPersistenceEnabled = data.persistenceEnabled;
            cachedSoundThresholds = (data.soundThresholds && data.soundThresholds.length > 0) ? data.soundThresholds : defaultSoundThresholds;
            cachedConfettiThresholds = (data.confettiThresholds && data.confettiThresholds.length > 0) ? data.confettiThresholds : defaultConfettiThresholds;
        });
    }

    chrome.storage.onChanged.addListener((changes, namespace) => {
        if (namespace !== 'local') return;
        if (changes.audioEnabled) cachedAudioEnabled = changes.audioEnabled.newValue;
        if (changes.confettiEnabled) cachedConfettiEnabled = changes.confettiEnabled.newValue;
        if (changes.persistenceEnabled) cachedPersistenceEnabled = changes.persistenceEnabled.newValue;
        if (changes.soundThresholds) cachedSoundThresholds = changes.soundThresholds.newValue;
        if (changes.confettiThresholds) cachedConfettiThresholds = changes.confettiThresholds.newValue;
    });

    loadAndCacheSettings();

    /*
     * How hiding works
     *
     * MyACT shows one section per test date plus a Superscore. Each subject of
     * each test (composite, math, science, english, reading, writing, STEM,
     * ELA) is a secret of its own, keyed like "September 2025::math".
     * Superscore subjects come from a specific test (the date under each
     * circle), so they share that test's key. Only the superscore composite is
     * its own group.
     *
     * Everything that gives a group away belongs to it: the score circle (its
     * colour shows your level), the percentile row and its person line, the
     * readiness bar, reporting-category results, the NCRC scale and its
     * message. Revealing any member reveals the whole group, once.
     *
     * Hiding is done with classes only; the page's own markup stays intact.
     */

    const SUBJECTS = ['composite', 'math', 'science', 'english', 'reading', 'writing', 'stem', 'ela'];
    const SUBJECT_NAMES = {
        composite: 'Composite score',
        math: 'Math score',
        science: 'Science score',
        english: 'English score',
        reading: 'Reading score',
        writing: 'Writing score',
        stem: 'STEM score',
        ela: 'ELA score'
    };
    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

    let revealed = new Set();

    function subjectOf(text) {
        const name = (text || '').trim().toLowerCase();
        return SUBJECTS.includes(name) ? name : null;
    }

    // "Sep 25" under a superscore circle -> "September 2025"
    function testFromShortDate(short) {
        const match = (short || '').trim().match(/^([A-Za-z]{3})\w*\s+(\d{2})$/);
        if (!match) return null;
        const month = MONTHS.find(m => m.startsWith(match[1]));
        return month ? `${month} 20${match[2]}` : null;
    }

    // Subjects the Superscore takes from a single test. Composite, STEM and
    // ELA are worked out from the Superscore itself, so they stay its own.
    const SOURCED = ['math', 'science', 'english', 'reading', 'writing'];

    // MyACT only draws the "Sep 25" under a circle on first render, so each
    // subject's source test is remembered once found
    const superscoreSources = new Map();

    function superscoreSource(panel, subject) {
        if (superscoreSources.has(subject)) return superscoreSources.get(subject);
        let source = null;
        for (const label of panel.querySelectorAll('svg.score-graph text.section-name')) {
            if (subjectOf(label.textContent) !== subject) continue;
            const date = label.closest('svg').querySelector(`text.section-date[x="${label.getAttribute('x')}"]`);
            source = date && testFromShortDate(date.textContent);
            if (source) break;
        }
        // otherwise (Writing never has a date) it is the test with the same score
        if (!source) {
            const own = sectionScore(panel, subject);
            if (own === null) return null;
            for (const other of document.querySelectorAll('.panel-scores')) {
                if (other === panel || sectionScore(other, subject) !== own) continue;
                const heading = other.querySelector('.score-date');
                if (heading) {
                    source = heading.textContent.trim();
                    break;
                }
            }
        }
        if (source) superscoreSources.set(subject, source);
        return source;
    }

    function sectionScore(panel, subject) {
        for (const label of panel.querySelectorAll('svg.score-graph text.section-name')) {
            if (subjectOf(label.textContent) !== subject) continue;
            const x = label.getAttribute('x');
            const score = label.closest('svg').querySelector(`text.score-large[x="${x}"]:not(.sat-mark), text.score-small[x="${x}"]:not(.sat-mark)`);
            if (score && isScore(score.textContent)) return score.textContent.trim();
        }
        for (const header of panel.querySelectorAll('.panel-section-header')) {
            const name = header.querySelector('.panel-section-header-text');
            if (!name || subjectOf(name.textContent) !== subject) continue;
            const score = header.querySelector('svg.score-graph text.score-large:not(.sat-mark), svg.score-graph text.score-small:not(.sat-mark)');
            if (score && isScore(score.textContent)) return score.textContent.trim();
        }
        return null;
    }

    function keyFor(el, subject) {
        const panel = el.closest('.panel-scores');
        const heading = panel && panel.querySelector('.score-date');
        const test = heading ? heading.textContent.trim() : 'latest';
        if (!/superscore/i.test(test)) return `${test}::${subject}`;
        const source = SOURCED.includes(subject) && superscoreSource(panel, subject);
        return source ? `${source}::${subject}` : `Superscore::${subject}`;
    }

    function revealLabel(key) {
        return `Reveal ${SUBJECT_NAMES[key.split('::')[1]] || 'score'}`;
    }

    // ---- registering members ----

    // kind: "disc" (a score circle), "on-disc" (the number on it), "blob"
    // (a bare number in a chart), "html" (a number in page text), "box" (a
    // chart whose bars or icons give the score away), "verdict" (a message)
    function register(el, key, kind, primary = false) {
        if (el.dataset.satKey) return;
        el.dataset.satKey = key;
        el.dataset.satKind = kind;
        if (primary) el.dataset.satPrimary = 'true';
        if (kind === 'disc' && el.closest('svg.score-graph')) {
            el.setAttribute('tabindex', '0');
            el.setAttribute('role', 'button');
        }
        setHidden(el, !revealed.has(key));
    }

    const HIDDEN_CLASS = {
        disc: 'sat-disc',
        'on-disc': 'sat-on-disc',
        blob: 'sat-blob',
        html: 'sat-hidden',
        box: 'sat-concealed',
        mark: 'sat-mark-shown'
    };

    // rough glyph widths in em, for placing a "?" before the number is drawn
    function estimateWidth(text) {
        return [...text.trim()].reduce((sum, ch) => sum + (/\d/.test(ch) ? 0.56 : ch === '%' ? 0.89 : 0.5), 0);
    }

    // A "?" stands in for every hidden number, like the extension's icon. It is
    // a copy of the number's own <text>, so it keeps the page's font, size and
    // position; a left-aligned number gets its "?" moved to the block's middle.
    function addMark(text, key) {
        if (text.dataset.satMarked) return;
        text.dataset.satMarked = 'true';
        const mark = text.cloneNode(false);
        [...mark.attributes].forEach(attr => {
            if (/^(ng-|data-|id$|tabindex$|role$|aria-)/.test(attr.name)) mark.removeAttribute(attr.name);
        });
        mark.setAttribute('class', [...text.classList]
            .filter(name => !name.startsWith('sat-') && !name.startsWith('ng-'))
            .concat('sat-mark')
            .join(' '));
        mark.setAttribute('aria-hidden', 'true');
        mark.textContent = '?';

        const anchor = getComputedStyle(text).textAnchor;
        if (anchor === 'start' || anchor === 'end') {
            const measured = text.getComputedTextLength ? text.getComputedTextLength() : 0;
            const half = measured > 0 ? `${measured / 2}` : `${estimateWidth(text.textContent) / 2}em`;
            mark.style.textAnchor = 'middle';
            mark.setAttribute('dx', anchor === 'start' ? half : `-${half}`);
        }

        text.after(mark);
        register(mark, key, 'mark');
    }

    function setHidden(el, hidden) {
        const kind = el.dataset.satKind;
        if (kind === 'verdict') {
            el.classList.toggle('sat-veiled', hidden);
            return;
        }
        el.classList.toggle(HIDDEN_CLASS[kind], hidden);
        if (kind === 'disc' || kind === 'box' || kind === 'html') {
            if (hidden) el.setAttribute('aria-label', revealLabel(el.dataset.satKey));
            else el.removeAttribute('aria-label');
        }
        if (kind === 'disc' && el.hasAttribute('role')) {
            if (hidden) {
                el.setAttribute('tabindex', '0');
                el.setAttribute('role', 'button');
            } else {
                el.removeAttribute('tabindex');
                el.removeAttribute('role');
            }
        }
    }

    function isScore(text) {
        return /^\d{1,2}$/.test(text.trim());
    }

    // Score circles: the big composite graph, the subject circles, and the
    // single circle at the top of each subject's details.
    function scanScoreGraphs() {
        document.querySelectorAll('svg.score-graph text.score-large, svg.score-graph text.score-small').forEach(text => {
            if (text.dataset.satKey || !isScore(text.textContent)) return;
            const svg = text.closest('svg');
            const x = text.getAttribute('x');
            let subject = null;
            const label = svg.querySelector(`text.section-name[x="${x}"]`);
            if (label) {
                subject = subjectOf(label.textContent);
            } else {
                const header = svg.closest('.panel-section-header');
                const name = header && header.querySelector('.panel-section-header-text');
                subject = name && subjectOf(name.textContent);
            }
            if (!subject) return;
            const key = keyFor(svg, subject);
            register(text, key, 'on-disc', true);
            addMark(text, key);
            const circle = [...svg.querySelectorAll('circle')].find(c => c.getAttribute('cx') === x);
            if (circle) register(circle, key, 'disc');
        });
    }

    // "How do I Compare?": one <g> per subject with score, person line and rank
    function scanCompare() {
        document.querySelectorAll('svg.score-compare g').forEach(row => {
            if (row.dataset.satKey) return;
            const label = row.querySelector('text.rank-label');
            const subject = label && subjectOf(label.textContent);
            if (!subject) return;
            const key = keyFor(row, subject);
            register(row, key, 'box');
            row.querySelectorAll('circle').forEach(c => register(c, key, 'disc'));
            row.querySelectorAll('text.rank-dark, text.rank-light').forEach(t => {
                register(t, key, 'on-disc', isScore(t.textContent));
                if (isScore(t.textContent)) addMark(t, key);
            });
            row.querySelectorAll('text.rank-percent').forEach(t => {
                register(t, key, 'blob');
                addMark(t, key);
            });
        });
    }

    // "Am I Ready for College?": score circle and a bar against the benchmark
    function scanReadiness() {
        document.querySelectorAll('svg.college-readiness').forEach(svg => {
            if (svg.dataset.satKey) return;
            const label = svg.querySelector('text.section-label');
            const subject = label && subjectOf(label.textContent);
            if (!subject) return;
            const key = keyFor(svg, subject);
            register(svg, key, 'box');
            svg.querySelectorAll('circle.readiness').forEach(c => register(c, key, 'disc'));
            svg.querySelectorAll('text.readiness').forEach(t => {
                register(t, key, 'on-disc', isScore(t.textContent));
                if (isScore(t.textContent)) addMark(t, key);
            });
        });
    }

    // NCRC scale and its message both follow the composite
    function scanNcrc() {
        document.querySelectorAll('svg.section-ncrc').forEach(svg => {
            if (svg.dataset.satKey) return;
            const key = keyFor(svg, 'composite');
            register(svg, key, 'box');
            // where the marker sits on the scale is the level, so it goes entirely
            svg.querySelectorAll('text.placement-score').forEach(t => register(t, key, 'on-disc'));
        });
        document.querySelectorAll('.ncrc-progress-text').forEach(el => {
            if (el.dataset.satKey) return;
            el.dataset.satHint = 'Shown with your Composite score';
            register(el, keyFor(el, 'composite'), 'verdict');
        });
    }

    // "My Score Details": reporting categories like "Algebra (8/8)" with a
    // percentage bar underneath
    function scanBreakdowns() {
        document.querySelectorAll('svg.section-breakdown').forEach(svg => {
            if (svg.dataset.satKey) return;
            const section = svg.closest('.panel-section');
            const name = section && section.querySelector('.panel-section-header-text');
            const subject = name && subjectOf(name.textContent);
            if (!subject) return;
            const key = keyFor(svg, subject);
            register(svg, key, 'box');
            svg.querySelectorAll('text.section-percent').forEach(t => {
                register(t, key, 'blob');
                addMark(t, key);
            });

            // cover the "(8/8)" in the text right before the chart
            const row = svg.closest('pwe-section-breakdown');
            const holder = row && row.parentElement;
            if (!holder || holder.dataset.satWrapped) return;
            holder.dataset.satWrapped = 'true';
            [...holder.childNodes].forEach(node => {
                if (node.nodeType !== Node.TEXT_NODE) return;
                const match = node.nodeValue.match(/\(\d+\/\d+\)/);
                if (!match) return;
                const numbers = node.splitText(match.index);
                numbers.splitText(match[0].length);
                const cover = document.createElement('span');
                numbers.replaceWith(cover);
                cover.appendChild(numbers);
                register(cover, key, 'html');
            });
        });
    }

    // the four Writing domain scores (2-12) beside the Writing circle
    function scanWritingDomains() {
        document.querySelectorAll('.container-writing-breakdown .col-xs-4').forEach(cell => {
            if (cell.dataset.satWrapped || !isScore(cell.textContent)) return;
            const row = cell.closest('.row-section-writing');
            if (!row) return;
            cell.dataset.satWrapped = 'true';
            // move the page's own text node so Angular can still update it
            const cover = document.createElement('span');
            cover.className = 'sat-cell';
            [...cell.childNodes].forEach(node => {
                if (node.nodeType === Node.TEXT_NODE) node.nodeValue = node.nodeValue.trim();
                cover.appendChild(node);
            });
            cell.appendChild(cover);
            register(cover, keyFor(row, 'writing'), 'html');
        });
    }

    function scan() {
        scanScoreGraphs();
        scanCompare();
        scanReadiness();
        scanNcrc();
        scanBreakdowns();
        scanWritingDomains();
    }

    function applyAll() {
        document.querySelectorAll('[data-sat-key]').forEach(el => setHidden(el, !revealed.has(el.dataset.satKey)));
    }

    // ---- revealing ----

    function persist() {
        if (!cachedPersistenceEnabled) return;
        chrome.storage.local.set({
            revealedScores: [...revealed]
        });
    }

    function revealGroup(key, origin, celebrate = true) {
        if (!key || revealed.has(key)) return;
        const rect = origin ? origin.getBoundingClientRect() : null;
        revealed.add(key);
        persist();
        document.querySelectorAll(`[data-sat-key="${CSS.escape(key)}"]`).forEach(el => {
            const wasHidden = el.classList.contains('sat-hidden');
            setHidden(el, false);
            if (wasHidden && celebrate) {
                el.classList.add('sat-wipe');
                setTimeout(() => el.classList.remove('sat-wipe'), 600);
            }
        });
        if (celebrate) celebrateGroup(key, rect);
    }

    function groupScore(key) {
        const primary = document.querySelector(`[data-sat-key="${CSS.escape(key)}"][data-sat-primary]`);
        return primary ? parseInt(primary.textContent.trim(), 10) : NaN;
    }

    function celebrateGroup(key, rect) {
        const score = groupScore(key);
        if (Number.isNaN(score)) return;
        const isWriting = key.endsWith('::writing');

        if (cachedAudioEnabled) {
            let sound;
            if (isWriting) {
                if (score >= 10) sound = 'audio/Victory.mp3';
                else if (score >= 8) sound = 'audio/Success_Trumpet.mp3';
                else if (score >= 6) sound = 'audio/Disappointed_Spongebob.mp3';
                else sound = 'audio/Boom.mp3';
            } else {
                const match = cachedSoundThresholds.find(t => score >= t.min && score <= t.max);
                sound = match && match.sound;
            }
            if (sound) {
                audioPlayer.pause();
                audioPlayer.currentTime = 0;
                audioPlayer.src = sound.startsWith('data:') ? sound : chrome.runtime.getURL(sound);
                const playing = audioPlayer.play();
                if (playing) playing.catch(error => console.error('ACT Score Hider: could not play sound', error));
            }
        }

        if (cachedConfettiEnabled && rect && typeof shootConfetti === 'function') {
            let amount;
            if (isWriting) {
                if (score >= 11) amount = 'high';
                else if (score >= 8) amount = 'medium';
                else if (score >= 6) amount = 'low';
            } else {
                const match = cachedConfettiThresholds.find(t => score >= t.min && score <= t.max);
                amount = match && match.amount;
            }
            const amounts = {
                low: { particleCount: 50, spread: 60 },
                medium: { particleCount: 100, spread: 100 },
                high: { particleCount: 200, spread: 160 }
            };
            if (amounts[amount]) {
                shootConfetti(rect.left + rect.width / 2, rect.top + rect.height / 2, amounts[amount]);
            }
        }
    }

    function showAllScores() {
        const keys = new Set([...document.querySelectorAll('[data-sat-key]')].map(el => el.dataset.satKey));
        keys.forEach(key => revealGroup(key, null, false));
    }

    function hideAllScores() {
        audioPlayer.pause();
        revealed = new Set();
        chrome.storage.local.set({
            revealedScores: []
        });
        applyAll();
    }

    const CLICKABLE = '.sat-disc, .sat-on-disc, .sat-blob, .sat-mark-shown, .sat-hidden, .sat-concealed';

    // capture phase, so the page's own handlers never swallow the click
    document.addEventListener('click', (e) => {
        const target = e.target.closest && e.target.closest(CLICKABLE);
        if (!target) return;
        e.preventDefault();
        e.stopPropagation();
        revealGroup(target.dataset.satKey, target);
        // a mouse click shouldn't leave MyACT's focus ring on the circle
        if (e.detail > 0 && typeof target.blur === 'function') target.blur();
    }, true);

    document.addEventListener('keydown', (e) => {
        const target = e.target.closest && e.target.closest(CLICKABLE);
        if (target && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            revealGroup(target.dataset.satKey, target);
            return;
        }
        if (e.ctrlKey && e.shiftKey && e.key === 'S') {
            e.preventDefault();
            showAllScores();
        } else if (e.ctrlKey && e.shiftKey && e.key === 'H') {
            e.preventDefault();
            hideAllScores();
        }
    }, true);

    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        if (request.action === 'showAll') showAllScores();
        else if (request.action === 'hideAll') hideAllScores();
        else if (request.action === 'getStatus') {
            const primaries = [...document.querySelectorAll('[data-sat-primary]')];
            const hidden = primaries.filter(el => !revealed.has(el.dataset.satKey)).length;
            sendResponse({
                hiddenCount: hidden,
                visibleCount: primaries.length - hidden,
                totalCount: primaries.length
            });
            return;
        }
        // answer straight away so the popup can refresh its status
        sendResponse({ ok: true });
    });

    // ---- startup ----

    // SVG text can't take a background, so a filter floods the text's box
    // with ink instead (used by .sat-blob in styles.css)
    function installInk() {
        if (document.getElementById('sat-ink-defs')) return;
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.id = 'sat-ink-defs';
        svg.setAttribute('aria-hidden', 'true');
        svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
        [['sat-ink', '#171a20'], ['sat-ink-hover', '#2e3541']].forEach(([id, color]) => {
            const filter = document.createElementNS(ns, 'filter');
            filter.id = id;
            // a touch inset on the right, so the block never meets a bar
            filter.setAttribute('x', '-0.02');
            filter.setAttribute('y', '0');
            filter.setAttribute('width', '1');
            filter.setAttribute('height', '1');
            const flood = document.createElementNS(ns, 'feFlood');
            flood.setAttribute('flood-color', color);
            filter.appendChild(flood);
            svg.appendChild(filter);
        });
        document.documentElement.appendChild(svg);
    }

    installInk();

    // hide everything straight away; stored reveals are applied once loaded
    scan();

    chrome.storage.local.get(['revealedScores', 'persistenceEnabled'], (data) => {
        if (data.persistenceEnabled !== undefined) cachedPersistenceEnabled = data.persistenceEnabled;
        if (cachedPersistenceEnabled && Array.isArray(data.revealedScores)) {
            data.revealedScores.forEach(key => revealed.add(key));
        }
        applyAll();
    });

    // Angular renders after this script runs. Scan in the next frame, before
    // the browser paints, so new scores never flash on screen.
    let scanQueued = false;
    new MutationObserver(() => {
        if (scanQueued) return;
        scanQueued = true;
        requestAnimationFrame(() => {
            scanQueued = false;
            scan();
        });
    }).observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true
    });

})();

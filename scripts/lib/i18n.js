const fs = require('node:fs');
const path = require('node:path');
const { ROOT_DIR, loadCvData, relPrefix } = require('./utils');

const SUPPORTED_LANGS = ['en', 'ee', 'ru'];

const LANG_META = {
    en: {
        code: 'en',
        htmlLang: 'en',
        hreflang: 'en',
        label: 'EN',
        nativeName: 'English',
        pathPrefix: '',
    },
    ee: {
        code: 'ee',
        htmlLang: 'et',
        hreflang: 'et',
        label: 'EE',
        nativeName: 'Eesti',
        pathPrefix: 'ee/',
    },
    ru: {
        code: 'ru',
        htmlLang: 'ru',
        hreflang: 'ru',
        label: 'RU',
        nativeName: 'Русский',
        pathPrefix: 'ru/',
    },
};

const UI_STRINGS = {
    en: {
        skipLink: 'Skip to main content',
        primaryNavAria: 'Primary navigation',
        langSwitcherAria: 'Language selector',
        nav: {
            overview: 'Overview',
            experience: 'Experience',
            projects: 'Projects',
            skills: 'Skills',
            architecture: 'Architecture',
            education: 'Education',
            contact: 'Contact',
        },
        themeDark: 'Dark',
        themeLight: 'Light',
        themeToDarkAria: 'Switch to dark theme',
        themeToLightAria: 'Switch to light theme',
        downloadCv: 'Download CV',
        downloadCvPdf: 'Download CV (PDF)',
        menu: 'Menu',
        menuAria: 'Toggle navigation menu',
        footerPortfolio: 'Portfolio',
        footerTargetedCvs: 'Targeted CVs',
        footerEmail: 'Email',
        heroDownloadPdf: 'Download CV (PDF)',
        heroContact: 'Contact',
        heroTargetedCvs: 'Targeted CVs',
        coreTechAria: 'Core technologies',
        expertiseEyebrow: 'Core Capabilities',
        expertiseTitle: 'Key Engineering Expertise',
        expertiseLead: 'Backend systems, asynchronous integration, and production reliability built on enterprise Java and polyglot tooling.',
        experienceEyebrow: 'Career Timeline',
        experienceTitle: 'Professional Experience',
        experienceLead: 'Chronological engineering record across enterprise Java backend platforms, high-load microservices, and JDK quality infrastructure.',
        primaryTechLabel: 'Primary technologies in role',
        additionalTechLabel: 'Additional role technologies',
        earlierRolesHeading: 'Earlier Engineering Roles (2001 – 2014)',
        projectsEyebrow: 'Engineering Case Studies',
        projectsTitle: 'Independent Projects & Open Source',
        projectsLead: 'Self-directed engineering case studies and verified public repositories spanning Java, Rust, Python, distributed concurrency, semantic search, and AI tooling.',
        problemLabel: 'Problem Statement',
        contextLabel: 'Engineering Context',
        architectureLabel: 'Architecture',
        challengesLabel: 'Technical Challenges',
        decisionsLabel: 'Design Decisions',
        reliabilityLabel: 'Reliability Considerations',
        outcomesLabel: 'Verified Outcomes',
        techStackLabel: 'Technology stack',
        diagramAltSuffix: 'architecture flow diagram',
        inspectBreakdown: 'Inspect interactive component breakdown',
        reposTitle: 'Selected Public GitHub Repositories',
        reposLeadPrefix: 'Verified public repositories from ',
        reposLeadSuffix: ' highlighting Rust, Java concurrency, JPA, quality automation, and MCP/AI tooling.',
        stackLabel: 'Stack',
        ciLabel: 'CI',
        updatedLabel: 'Updated',
        repositoryLink: 'Repository',
        documentationLink: 'Documentation',
        archEyebrow: 'Systems Design',
        archTitle: 'Architecture Portfolio',
        archLead: 'Interactive component flows based exclusively on independent personal projects, open-source software, and educational reference architectures—unrelated to any employer systems.',
        archTabsAria: 'Architecture diagrams',
        selectedComponent: 'Selected Component',
        engineeringConceptsLabel: 'Engineering Concepts',
        designTradeoffLabel: 'Design Trade-off',
        inspectComponentsLabel: 'Inspect Components (Click or Enter)',
        conceptsHeading: 'Distributed-Systems Concepts Across Portfolio',
        conceptsLead: 'Core distributed engineering principles applied across public projects and reference designs.',
        conceptsAria: 'Engineering concepts',
        skillsEyebrow: 'Technical Matrix',
        skillsTitle: 'Technical Skills & Evidence',
        skillsLead: 'Categorised by engineering domain and backed by role or repository evidence—distinguishing core production skills from additional and personal project technologies.',
        skillsFilterAria: 'Filter skills by experience context',
        legendAria: 'Experience context legend',
        tierCore: 'Core professional',
        tierAdditional: 'Additional professional',
        tierPersonal: 'Personal / independent',
        filterAll: 'All',
        filterCore: 'Core',
        filterAdditional: 'Additional',
        filterPersonal: 'Personal',
        eduEyebrow: 'Academic Background',
        eduTitle: 'Education, Languages & Interests',
        eduHeading: 'Education',
        languagesHeading: 'Languages',
        interestsHeading: 'Interests',
        contactEyebrow: 'Recruiter & Hiring Contact',
        contactTitle: 'Get in Touch & Download Targeted CVs',
        contactLeadPrefix: 'Based in ',
        contactLeadSuffix: '. Direct contact channels and role-specific ATS-friendly PDF resumes generated from a single verified profile.',
        downloadSeniorJavaCv: 'Download Senior Java CV',
        sendEmail: 'Send Email',
        copyEmailBtn: 'Copy Email Address',
        copiedTemplate: 'Copied {email} to clipboard.',
        copyFallbackTemplate: 'Email address: {email}',
        viewLinkedin: 'View LinkedIn',
        viewGithub: 'View GitHub',
        targetedVersionsAria: 'Targeted CV versions',
        viewCv: 'View CV',
        pdfShort: 'PDF',
        backToPortfolio: 'Back to Main Portfolio',
        backToPortfolioShort: 'Back to Portfolio',
        allCvVersions: 'All CV Versions',
        targetedCvsTitle: 'Targeted CV Versions',
        targetedCvsDesc: 'Role-specific Senior Java, Distributed Systems, Fintech, Wise, AI/MCP, and Full CV web and PDF versions for Denis Stepulenok.',
        targetedCvsLeadPrefix: 'Role-specific web and ATS-friendly A4 PDF resumes generated from a single verified source of truth (',
        targetedCvsLeadSuffix: ').',
        openWebCv: 'Open Web CV',
        downloadPdf: 'Download PDF',
        downloadAtsPdf: 'Download ATS PDF',
        problemShort: 'Problem',
        stackShort: 'Stack',
        keyHighlights: 'Key Highlights',
        prioritisedSkills: 'Prioritised Skills',
        professionalExperience: 'Professional Experience',
        selectedProjects: 'Selected Projects',
        selectedRepos: 'Selected Public Repositories',
        otherTargetedCvs: 'Other Targeted CV Versions',
        consultingUrl: 'https://creatorslab.ee/stden',
        aiServicesUrl: 'https://creatorslab.ee/ai-services/en/',
        viewConsulting: 'B2B AI & Backend Consulting',
        footerConsulting: 'B2B Consulting',
    },
    ee: {
        skipLink: 'Liigu põhisisu juurde',
        primaryNavAria: 'Põhinavigatsioon',
        langSwitcherAria: 'Keele valik',
        nav: {
            overview: 'Ülevaade',
            experience: 'Töökogemus',
            projects: 'Projektid',
            skills: 'Oskused',
            architecture: 'Arhitektuur',
            education: 'Haridus',
            contact: 'Kontakt',
        },
        themeDark: 'Tume',
        themeLight: 'Hele',
        themeToDarkAria: 'Tume teema',
        themeToLightAria: 'Hele teema',
        downloadCv: 'Laadi CV',
        downloadCvPdf: 'Laadi CV (PDF)',
        menu: 'Menüü',
        menuAria: 'Ava navigatsioonimenüü',
        footerPortfolio: 'Portfell',
        footerTargetedCvs: 'Sihtotstarbelised CV-d',
        footerEmail: 'E-post',
        heroDownloadPdf: 'Laadi alla CV (PDF)',
        heroContact: 'Kontakt',
        heroTargetedCvs: 'Sihtotstarbelised CV-d',
        coreTechAria: 'Põhitehnoloogiad',
        expertiseEyebrow: 'Põhipädevused',
        expertiseTitle: 'Peamised inseneriteadmised',
        expertiseLead: 'Ärikriitilised taustsüsteemid, asünkroonsed integratsioonid ja töökindlus Java ning mitmekeelse tööriistakomplekti baasil.',
        experienceEyebrow: 'Karjääritee',
        experienceTitle: 'Töökogemus',
        experienceLead: 'Kronoloogiline inseneritöö kogemus Java taustaplatvormide, suure koormusega mikroteenuste ja JDK kvaliteeditaristu vallas.',
        primaryTechLabel: 'Põhitehnoloogiad rollis',
        additionalTechLabel: 'Täiendavad tehnoloogiad rollis',
        earlierRolesHeading: 'Varasemad insenerirollid (2001 – 2014)',
        projectsEyebrow: 'Inseneritöö juhtumid',
        projectsTitle: 'Iseseisvad projektid ja avatud lähtekood',
        projectsLead: 'Iseseisvad inseneriprojektid ja avalikud repositooriumid Java, Rusti, Pythoni, hajuskonkurentsuse, semantilise otsingu ja AI tööriistade alal.',
        problemLabel: 'Probleemipüstitus',
        contextLabel: 'Insenerikontekst',
        architectureLabel: 'Arhitektuur',
        challengesLabel: 'Tehnilised väljakutsed',
        decisionsLabel: 'Arhitektuuriotsused',
        reliabilityLabel: 'Töökindluse kaalutlused',
        outcomesLabel: 'Tõendatud tulemused',
        techStackLabel: 'Tehnoloogiapinu',
        diagramAltSuffix: 'arhitektuuri vooskeem',
        inspectBreakdown: 'Vaata komponentide interaktiivset jaotust',
        reposTitle: 'Valitud avalikud GitHubi repositooriumid',
        reposLeadPrefix: 'Kontrollitud avalikud repositooriumid kontol ',
        reposLeadSuffix: ', mis keskenduvad Rustile, Java konkurentsusele, JPA-le, kvaliteediautomaatikale ja MCP/AI tööriistadele.',
        stackLabel: 'Pinu',
        ciLabel: 'CI',
        updatedLabel: 'Uuendatud',
        repositoryLink: 'Repositoorium',
        documentationLink: 'Dokumentatsioon',
        archEyebrow: 'Süsteemidisain',
        archTitle: 'Arhitektuuriportfell',
        archLead: 'Interaktiivsed komponentide vood põhinevad eranditult isiklikel projektidel, avatud lähtekoodil ja hariduslikel näidisarhitektuuridel — sõltumatult tööandjate süsteemidest.',
        archTabsAria: 'Arhitektuuridiagrammid',
        selectedComponent: 'Valitud komponent',
        engineeringConceptsLabel: 'Inseneripõhimõtted',
        designTradeoffLabel: 'Disainikompromiss',
        inspectComponentsLabel: 'Uuri komponente (klõps või Enter)',
        conceptsHeading: 'Hajussüsteemide põhimõtted portfellis',
        conceptsLead: 'Avalikes projektides ja näidisdisainides rakendatud hajussüsteemide põhiprintsiibid.',
        conceptsAria: 'Inseneripõhimõtted',
        skillsEyebrow: 'Tehniline maatriks',
        skillsTitle: 'Oskused ja tõendusmaterjal',
        skillsLead: 'Valdkondade kaupa struktureeritud oskused koos rolli- ja projektiviidetega — eristades igapäevast põhipädevust täiendavatest ning isiklike projektide tehnoloogiatest.',
        skillsFilterAria: 'Filtreeri oskusi kasutuskonteksti järgi',
        legendAria: 'Kogemuskonteksti legend',
        tierCore: 'Põhioskused töös',
        tierAdditional: 'Täiendavad oskused',
        tierPersonal: 'Isiklikud projektid',
        filterAll: 'Kõik',
        filterCore: 'Põhioskused',
        filterAdditional: 'Lisaks',
        filterPersonal: 'Isiklikud',
        eduEyebrow: 'Akadeemiline taust',
        eduTitle: 'Haridus, keeled ja huvid',
        eduHeading: 'Haridus',
        languagesHeading: 'Keeled',
        interestsHeading: 'Huvid',
        contactEyebrow: 'Kontakt värbajatele ja juhtidele',
        contactTitle: 'Võta ühendust ja laadi alla sihtotstarbelised CV-d',
        contactLeadPrefix: 'Asukoht: ',
        contactLeadSuffix: '. Otsesed kontaktkanalid ja rollipõhised ATS-sõbralikud PDF-elulookirjeldused ühest kontrollitud profiilist.',
        downloadSeniorJavaCv: 'Laadi alla Senior Java CV',
        sendEmail: 'Saada e-kiri',
        copyEmailBtn: 'Kopeeri e-posti aadress',
        copiedTemplate: 'E-posti aadress {email} kopeeriti lõikelauale.',
        copyFallbackTemplate: 'E-posti aadress: {email}',
        viewLinkedin: 'Vaata LinkedIni',
        viewGithub: 'Vaata GitHubi',
        targetedVersionsAria: 'Sihtotstarbelised CV versioonid',
        viewCv: 'Vaata CV-d',
        pdfShort: 'PDF',
        backToPortfolio: 'Tagasi põhiportfelli',
        backToPortfolioShort: 'Tagasi portfelli',
        allCvVersions: 'Kõik CV versioonid',
        targetedCvsTitle: 'Sihtotstarbelised CV versioonid',
        targetedCvsDesc: 'Rollipõhised Senior Java, hajussüsteemide, fintechi, Wise, AI/MCP ja täieliku CV veebi- ja PDF-versioonid — Denis Stepulenok.',
        targetedCvsLeadPrefix: 'Rollipõhised veebi- ja ATS-sõbralikud A4 PDF-elulookirjeldused ühest kontrollitud allikast (',
        targetedCvsLeadSuffix: ').',
        openWebCv: 'Ava veebi-CV',
        downloadPdf: 'Laadi PDF',
        downloadAtsPdf: 'Laadi alla ATS PDF',
        problemShort: 'Probleem',
        stackShort: 'Pinu',
        keyHighlights: 'Peamised fookuspunktid',
        prioritisedSkills: 'Prioriteetsed oskused',
        professionalExperience: 'Töökogemus',
        selectedProjects: 'Valitud projektid',
        selectedRepos: 'Valitud avalikud repositooriumid',
        otherTargetedCvs: 'Muud sihtotstarbelised CV versioonid',
        consultingUrl: 'https://creatorslab.ee/et/stden',
        aiServicesUrl: 'https://creatorslab.ee/ai-services/et/',
        viewConsulting: 'B2B AI ja backend-konsultatsioon',
        footerConsulting: 'B2B konsultatsioon',
    },
    ru: {
        skipLink: 'Перейти к основному содержанию',
        primaryNavAria: 'Основная навигация',
        langSwitcherAria: 'Выбор языка',
        nav: {
            overview: 'Обзор',
            experience: 'Опыт',
            projects: 'Проекты',
            skills: 'Навыки',
            architecture: 'Архитектура',
            education: 'Образование',
            contact: 'Контакты',
        },
        themeDark: 'Тёмная',
        themeLight: 'Светлая',
        themeToDarkAria: 'Тёмная тема',
        themeToLightAria: 'Светлая тема',
        downloadCv: 'Скачать CV',
        downloadCvPdf: 'Скачать CV (PDF)',
        menu: 'Меню',
        menuAria: 'Открыть меню навигации',
        footerPortfolio: 'Портфолио',
        footerTargetedCvs: 'Профильные резюме',
        footerEmail: 'Email',
        heroDownloadPdf: 'Скачать резюме (PDF)',
        heroContact: 'Связаться',
        heroTargetedCvs: 'Профильные резюме',
        coreTechAria: 'Ключевые технологии',
        expertiseEyebrow: 'Ключевые компетенции',
        expertiseTitle: 'Основные области экспертизы',
        expertiseLead: 'Корпоративные бэкенд-системы, асинхронные интеграции и производственная надёжность на базе Java и полиглотного стека.',
        experienceEyebrow: 'Карьерный путь',
        experienceTitle: 'Опыт работы',
        experienceLead: 'Хронология инженерной работы над корпоративными Java-платформами, высоконагруженными микросервисами и инфраструктурой качества JDK.',
        primaryTechLabel: 'Основные технологии на позиции',
        additionalTechLabel: 'Дополнительные технологии',
        earlierRolesHeading: 'Ранний опыт разработки (2001 – 2014)',
        projectsEyebrow: 'Инженерные кейсы',
        projectsTitle: 'Независимые проекты и Open Source',
        projectsLead: 'Самостоятельные инженерные проекты и публичные репозитории на Java, Rust и Python: распределённая конкурентность, семантический поиск и AI-инструменты.',
        problemLabel: 'Постановка задачи',
        contextLabel: 'Инженерный контекст',
        architectureLabel: 'Архитектура',
        challengesLabel: 'Технические сложности',
        decisionsLabel: 'Архитектурные решения',
        reliabilityLabel: 'Обеспечение надёжности',
        outcomesLabel: 'Подтверждённые результаты',
        techStackLabel: 'Стек технологий',
        diagramAltSuffix: 'схема архитектуры',
        inspectBreakdown: 'Открыть интерактивный разбор компонентов',
        reposTitle: 'Избранные публичные репозитории GitHub',
        reposLeadPrefix: 'Проверенные публичные репозитории в ',
        reposLeadSuffix: ': проекты на Rust, утилиты конкурентности для Java, JPA, автоматизация контроля качества и MCP/AI-инструменты.',
        stackLabel: 'Стек',
        ciLabel: 'CI',
        updatedLabel: 'Обновлён',
        repositoryLink: 'Репозиторий',
        documentationLink: 'Документация',
        archEyebrow: 'Проектирование систем',
        archTitle: 'Портфолио архитектур',
        archLead: 'Интерактивные схемы компонентов построены исключительно на личных проектах, open-source разработках и учебных референсных архитектурах — без связи с системами работодателей.',
        archTabsAria: 'Архитектурные схемы',
        selectedComponent: 'Выбранный компонент',
        engineeringConceptsLabel: 'Инженерные принципы',
        designTradeoffLabel: 'Архитектурный компромисс',
        inspectComponentsLabel: 'Выберите компонент (клик или Enter)',
        conceptsHeading: 'Принципы распределённых систем в проектах',
        conceptsLead: 'Базовые принципы распределённых систем, применённые в публичных проектах и референсных схемах.',
        conceptsAria: 'Инженерные принципы',
        skillsEyebrow: 'Техническая матрица',
        skillsTitle: 'Навыки и подтверждённый стек',
        skillsLead: 'Разделение по инженерным доменам с опорой на опыт работы и публичные проекты — от основного продакшн-стека до дополнительного и пет-проектов.',
        skillsFilterAria: 'Фильтр навыков по контексту опыта',
        legendAria: 'Легенда уровня применения',
        tierCore: 'Основной продакшн',
        tierAdditional: 'Дополнительный стек',
        tierPersonal: 'Личные проекты / OSS',
        filterAll: 'Все',
        filterCore: 'Основные',
        filterAdditional: 'Доп. стек',
        filterPersonal: 'Личные проекты',
        eduEyebrow: 'Образование и языки',
        eduTitle: 'Образование, языки и интересы',
        eduHeading: 'Образование',
        languagesHeading: 'Языки',
        interestsHeading: 'Интересы',
        contactEyebrow: 'Контакты для рекрутеров и нанимающих менеджеров',
        contactTitle: 'Связаться и скачать профильные резюме',
        contactLeadPrefix: 'Локация: ',
        contactLeadSuffix: '. Прямые каналы связи и профильные ATS-совместимые PDF-резюме, собранные из единого проверенного источника.',
        downloadSeniorJavaCv: 'Скачать Senior Java CV',
        sendEmail: 'Написать письмо',
        copyEmailBtn: 'Скопировать Email',
        copiedTemplate: 'Адрес {email} скопирован в буфер обмена.',
        copyFallbackTemplate: 'Адрес электронной почты: {email}',
        viewLinkedin: 'Профиль LinkedIn',
        viewGithub: 'Профиль GitHub',
        targetedVersionsAria: 'Профильные версии резюме',
        viewCv: 'Открыть резюме',
        pdfShort: 'PDF',
        backToPortfolio: 'Вернуться в основное портфолио',
        backToPortfolioShort: 'Назад в портфолио',
        allCvVersions: 'Все версии резюме',
        targetedCvsTitle: 'Профильные версии резюме',
        targetedCvsDesc: 'Профильные веб-версии и ATS PDF-резюме для Senior Java, распределённых систем, финтеха, Wise, AI/MCP и полного резюме — Денис Степуленок.',
        targetedCvsLeadPrefix: 'Специализированные веб-страницы и ATS-совместимые PDF A4 из единого источника данных (',
        targetedCvsLeadSuffix: ').',
        openWebCv: 'Открыть веб-версию',
        downloadPdf: 'Скачать PDF',
        downloadAtsPdf: 'Скачать ATS PDF',
        problemShort: 'Задача',
        stackShort: 'Стек',
        keyHighlights: 'Ключевые достижения',
        prioritisedSkills: 'Приоритетные навыки',
        professionalExperience: 'Опыт работы',
        selectedProjects: 'Избранные проекты',
        selectedRepos: 'Избранные публичные репозитории',
        otherTargetedCvs: 'Другие профильные версии резюме',
        consultingUrl: 'https://creatorslab.ee/ru/stden',
        aiServicesUrl: 'https://creatorslab.ee/ai-services/',
        viewConsulting: 'B2B AI и Backend-консалтинг',
        footerConsulting: 'B2B-консалтинг',
    },
};

function getLangMeta(lang = 'en') {
    return LANG_META[lang] || LANG_META.en;
}

function getUiStrings(lang = 'en') {
    return UI_STRINGS[lang] || UI_STRINGS.en;
}

function buildLanguageLinks({ depth = 0, lang = 'en', pagePath = 'index.html' } = {}) {
    const prefix = relPrefix(depth);
    const isTech = pagePath.startsWith('tech/');
    return SUPPORTED_LANGS.map((code) => {
        const meta = LANG_META[code];
        let href;
        if (isTech) {
            href = code === 'en' ? `${prefix}${pagePath}` : `${prefix}${meta.pathPrefix}index.html#skills`;
        } else {
            href = `${prefix}${meta.pathPrefix}${pagePath}`;
        }
        return {
            code,
            label: meta.label,
            nativeName: meta.nativeName,
            hreflang: meta.hreflang,
            href,
            active: code === lang,
        };
    });
}

function buildAlternateUrls(baseUrl, pagePath = 'index.html') {
    if (!baseUrl || pagePath.startsWith('tech/')) return [];
    const rel = pagePath === 'index.html' ? '' : pagePath;
    const links = SUPPORTED_LANGS.map((code) => {
        const meta = LANG_META[code];
        return {
            hreflang: meta.hreflang,
            href: `${baseUrl}/${meta.pathPrefix}${rel}`,
        };
    });
    links.push({
        hreflang: 'x-default',
        href: `${baseUrl}/${rel}`,
    });
    return links;
}

function mergeByKey(baseList, overlayList, keyField) {
    if (!Array.isArray(baseList) || !Array.isArray(overlayList)) return baseList;
    const byKey = new Map(overlayList.filter((item) => item && item[keyField] !== undefined).map((item) => [item[keyField], item]));
    return baseList.map((item) => {
        const patch = byKey.get(item[keyField]);
        if (!patch) return item;
        const merged = { ...item, ...patch };
        if (Array.isArray(item.nodes) && Array.isArray(patch.nodes)) {
            merged.nodes = mergeByKey(item.nodes, patch.nodes, 'id');
        }
        return merged;
    });
}

function mergeByIndex(baseList, overlayList) {
    if (!Array.isArray(baseList) || !Array.isArray(overlayList)) return baseList;
    return baseList.map((item, idx) => {
        const patch = overlayList[idx];
        if (patch === undefined) return item;
        if (typeof item === 'object' && item !== null && typeof patch === 'object' && patch !== null) {
            return { ...item, ...patch };
        }
        return patch;
    });
}

function mergeLocalizedData(baseData, overlay) {
    if (!overlay || typeof overlay !== 'object') return baseData;
    const cloned = JSON.parse(JSON.stringify(baseData));
    if (overlay.site) {
        cloned.site = { ...cloned.site, ...overlay.site };
    }
    if (overlay.profile) {
        cloned.profile = {
            ...cloned.profile,
            ...overlay.profile,
            availability: overlay.profile.availability
                ? { ...cloned.profile.availability, ...overlay.profile.availability }
                : cloned.profile.availability,
        };
    }
    cloned.expertise = mergeByKey(cloned.expertise, overlay.expertise, 'id');
    cloned.experience = mergeByKey(cloned.experience, overlay.experience, 'id');
    cloned.caseStudies = mergeByKey(cloned.caseStudies, overlay.caseStudies, 'id');
    cloned.githubProjects = mergeByKey(cloned.githubProjects, overlay.githubProjects, 'name');
    cloned.architectureDiagrams = mergeByKey(cloned.architectureDiagrams, overlay.architectureDiagrams, 'slug');
    cloned.engineeringConcepts = mergeByIndex(cloned.engineeringConcepts, overlay.engineeringConcepts);
    cloned.skills = mergeByKey(cloned.skills, overlay.skills, 'id');
    cloned.education = mergeByIndex(cloned.education, overlay.education);
    cloned.languages = mergeByIndex(cloned.languages, overlay.languages);
    cloned.interests = mergeByIndex(cloned.interests, overlay.interests);
    cloned.variants = mergeByKey(cloned.variants, overlay.variants, 'slug');
    return cloned;
}

function loadLocalizedCvData(lang = 'en', rootDir = ROOT_DIR, baseData = null) {
    const base = baseData || loadCvData(rootDir);
    if (!SUPPORTED_LANGS.includes(lang) || lang === 'en') {
        return base;
    }
    const overlayPath = path.join(rootDir, 'data', 'i18n', `${lang}.json`);
    if (!fs.existsSync(overlayPath)) {
        return base;
    }
    const overlay = JSON.parse(fs.readFileSync(overlayPath, 'utf8'));
    return mergeLocalizedData(base, overlay);
}

module.exports = {
    SUPPORTED_LANGS,
    LANG_META,
    UI_STRINGS,
    getLangMeta,
    getUiStrings,
    buildLanguageLinks,
    buildAlternateUrls,
    mergeLocalizedData,
    loadLocalizedCvData,
};

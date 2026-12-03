import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterChatsByWorkspace,
  detectAppCreationIntent,
  generateProjectFilesForApp,
  validateWindowsPath,
  generateAppSourceCode,
  buildTailoredRecords,
  buildAppSpec,
  applyAppSpecUpdate,
  normalizeAppSpec,
  auditProjectWorkspace,
  resolveProjectPromptRoute,
  resolveAppExperience,
  validateExistingProjectPath,
  inferImportedProjectProfile,
  extractModelPreviewSpec,
  detectTargetScript,
  extractModifiedScript,
  extractAllModifiedScripts,
  resolveFullRelativePath,
  resolveProjectOutputPath,
  upsertProjectFileContent,
  MAX_PROMPT_CHARS,
} from './workspace.ts';
import { generateProjectReasoning } from './aiReasoning.ts';
import type { ChatItem, ProjectFileNode } from '../types/index.ts';

const mockChats: ChatItem[] = [
  { id: '1', title: 'React App Refactor', kind: 'project', modelName: 'qwen2.5-coder:7b', timestamp: '10m ago', messageCount: 4 },
  { id: '2', title: 'Explain Quantum Computing', kind: 'chat', modelName: 'llama3.2:3b', timestamp: '1h ago', messageCount: 2 },
  { id: '3', title: 'Cyberpunk City Skyline', kind: 'image', modelName: 'flux-schnell', timestamp: '2h ago', messageCount: 1 },
  { id: '4', title: 'Product Launch Teaser', kind: 'video', modelName: 'cogvideox-5b', timestamp: '1d ago', messageCount: 1 },
  { id: '5', title: 'Backend Auth API', kind: 'project', modelName: 'qwen2.5-coder:7b', timestamp: '3d ago', messageCount: 8 },
];

test('strict workspace isolation: project workspace sees only project chats', () => {
  const result = filterChatsByWorkspace(mockChats, 'project');
  assert.equal(result.length, 2);
  assert.ok(result.every((c) => c.kind === 'project'));
});

test('active project prompts update in place even when the prompt names the app differently', () => {
  assert.equal(resolveProjectPromptRoute({
    prompt: 'create a pos system for restaurants that can handle ordering and list of menu items with picture',
    activeWorkspace: 'project',
    targetChatKind: 'project',
    targetChatId: 'restaurant-pos',
    activeChatId: 'restaurant-pos',
    hasLockedPath: true,
    hasAppAlreadyCreated: true,
    appCreationIntent: true,
  }), 'update-project');
});

test('an explicit new project request can branch from an active project', () => {
  assert.equal(resolveProjectPromptRoute({
    prompt: 'create a new separate project for a weather dashboard',
    activeWorkspace: 'project',
    targetChatKind: 'project',
    targetChatId: 'restaurant-pos',
    activeChatId: 'restaurant-pos',
    hasLockedPath: true,
    hasAppAlreadyCreated: true,
    appCreationIntent: true,
  }), 'create-project');
});

test('an uninitialized project still asks for a path before writing files', () => {
  assert.equal(resolveProjectPromptRoute({
    prompt: 'build a restaurant POS system',
    activeWorkspace: 'project',
    targetChatKind: 'project',
    targetChatId: 'new-project',
    activeChatId: 'new-project',
    hasLockedPath: false,
    hasAppAlreadyCreated: false,
    appCreationIntent: true,
  }), 'create-project');
});

test('strict workspace isolation: chat workspace never sees project or media chats', () => {
  const result = filterChatsByWorkspace(mockChats, 'chat');
  assert.equal(result.length, 1);
  assert.equal(result[0].id, '2');
  assert.equal(result[0].kind, 'chat');
});

test('scoped search: searches only within the isolated workspace', () => {
  const searchResult = filterChatsByWorkspace(mockChats, 'project', 'Auth');
  assert.equal(searchResult.length, 1);
  assert.equal(searchResult[0].title, 'Backend Auth API');

  // Searching for query that exists in chat kind yields empty in project kind
  const emptyResult = filterChatsByWorkspace(mockChats, 'project', 'Quantum');
  assert.equal(emptyResult.length, 0);
});

test('project path validation: rejects drive roots and system directories', () => {
  assert.equal(validateWindowsPath('C:\\').valid, false);
  assert.equal(validateWindowsPath('D:').valid, false);
  assert.equal(validateWindowsPath('G:').valid, false);
  assert.equal(validateWindowsPath('C:\\Windows').valid, false);
  assert.equal(validateWindowsPath('C:\\Program Files\\App').valid, false);
  assert.equal(validateWindowsPath('C:\\Users\\Admin').valid, false);

  const localValid = validateWindowsPath('C:\\Projects\\MyApp');
  assert.equal(localValid.valid, true);
  assert.equal(localValid.isCloud, false);

  const localWorkspace = validateWindowsPath('D:\\Workspaces\\Antigravity');
  assert.equal(localWorkspace.valid, true);
  assert.equal(localWorkspace.isCloud, false);

  // Cloud storage validation (Google Drive, OneDrive, TagAI Vault)
  const gDriveValid = validateWindowsPath('G:\\My Drive\\Projects\\MobileApp');
  assert.equal(gDriveValid.valid, true);
  assert.equal(gDriveValid.isCloud, true);
  assert.match(gDriveValid.message, /cloud/i);

  const oneDriveValid = validateWindowsPath('O:\\OneDrive-Workspaces\\CloudProject');
  assert.equal(oneDriveValid.valid, true);
  assert.equal(oneDriveValid.isCloud, true);

  const vaultValid = validateWindowsPath('T:\\TagAI-Vault\\Encrypted-Projects');
  assert.equal(vaultValid.valid, true);
  assert.equal(vaultValid.isCloud, true);
});

test('detectAppCreationIntent accurately detects app prompts and categories', () => {
  // Test "create an app" general prompt
  const res1 = detectAppCreationIntent('create an app');
  assert.equal(res1.isAppCreation, true);
  assert.equal(res1.appType, 'generic');
  assert.ok(res1.suggestedPath.startsWith('C:\\Projects\\'));

  // Test "create mobile app"
  const res2 = detectAppCreationIntent('create mobile app');
  assert.equal(res2.isAppCreation, true);
  assert.equal(res2.appType, 'generic');

  // Test "build a calculator app"
  const res3 = detectAppCreationIntent('build a calculator app');
  assert.equal(res3.isAppCreation, true);
  assert.equal(res3.appType, 'generic');
  assert.equal(res3.appName, 'Calculator App');

  // Test "create todo app"
  const res4 = detectAppCreationIntent('create a todo app');
  assert.equal(res4.isAppCreation, true);
  assert.equal(res4.appType, 'generic');

  // Test "create a project"
  const res5 = detectAppCreationIntent('create a project');
  assert.equal(res5.isAppCreation, true);
  assert.equal(res5.appType, 'generic');

  // Test non-creation prompt
  const res6 = detectAppCreationIntent('explain how transformers work');
  assert.equal(res6.isAppCreation, false);

  // Test file tree generation for newly created app
  const files = generateProjectFilesForApp('Calculator App', 'calculator', 'C:\\Projects\\Calculator-App');
  assert.ok(Array.isArray(files));
  assert.ok(files.some((f: any) => f.name === 'src' && f.isDir));
  assert.ok(files.some((f: any) => f.name === 'package.json'));
  assert.ok(files.some((f: any) => f.name === '.tagai'));
});

test('detectAppCreationIntent preserves an explicit project name and Windows path', () => {
  const result = detectAppCreationIntent(
    'Create a new project named New Project Parser Check at C:\\Projects\\tagai-new-project-check. Build a small counter app with a visible UI.',
    true,
  );
  assert.equal(result.appName, 'New Project Parser Check');
  assert.equal(result.suggestedPath, 'C:\\Projects\\tagai-new-project-check');
  assert.equal(result.appType, 'generic');
});

test('game prompts remain prompt-driven instead of selecting a game template', () => {
  const intent = detectAppCreationIntent('Create a new project named Brick Breaker Game at C:\\Projects\\brick-breaker. Build a playable game with keyboard controls.', true);
  assert.equal(intent.appType, 'generic');
  const source = generateAppSourceCode(intent.appName, intent.appType, 'Build a playable brick breaker game', intent.suggestedFeatures);
  assert.match(source, /Prompt-driven workspace/);
  assert.match(source, /Prompt-defined records/);
  assert.match(source, /Build a playable brick breaker game/);
});

test('chess prompts preserve requested capabilities without a chess template', () => {
  const intent = detectAppCreationIntent('Create a new project named Chess Game at C:\\Projects\\chess-game. Build a playable chess game with a real 8x8 board UI.', true);
  assert.equal(intent.appType, 'generic');
  const source = generateAppSourceCode(intent.appName, intent.appType, 'Build a playable chess game with a real 8x8 board UI', intent.suggestedFeatures);
  assert.match(source, /Real 8x8 Board UI/i);
  assert.match(source, /Prompt-driven workspace/);
  assert.doesNotMatch(source, /INITIAL_BOARD|BRICKS|Chess board/);
});

test('tactical shooter prompts preserve all requested capabilities without a shooter template', () => {
  const prompt = 'Create a desktop EXE first-person tactical shooter game inspired by Counter-Strike with original assets, health, armor, ammo, teams, buy menu, scoreboard, and restart controls.';
  const intent = detectAppCreationIntent(prompt, true);
  assert.equal(intent.appType, 'generic');
  assert.equal(intent.domain, 'custom');
  assert.equal(resolveAppExperience({ appType: intent.appType, title: intent.appName, prompt, features: intent.suggestedFeatures }).id, 'generic');
  const source = generateAppSourceCode(intent.appName, intent.appType, prompt, intent.suggestedFeatures);
  assert.match(source, /Original Assets/);
  assert.match(source, /Health/);
  assert.match(source, /Buy menu/i);
  assert.match(source, /Scoreboard/);
  assert.doesNotMatch(source, /Harbor District|Patient Record|Stock Items/);
});

test('strategy and RPG prompts expose prompt-requested adaptive controls', () => {
  const prompt = 'Create a strategy game like Diablo or Starcraft with a real map, units, resource management, enemy AI, selectable AI difficulty, campaign turns, and restart controls.';
  const intent = detectAppCreationIntent(prompt, true);
  assert.equal(intent.appType, 'generic');
  assert.equal(intent.domain, 'custom');
  const source = generateAppSourceCode(intent.appName, intent.appType, prompt, intent.suggestedFeatures);
  assert.match(source, /Real Map/);
  assert.match(source, /Units/);
  assert.match(source, /Selectable AI Difficulty/i);
  assert.match(source, /Campaign Turns/);
  assert.match(source, /Adaptive/);
  assert.doesNotMatch(source, /Strategy board|Patient Record|Stock Items|BRICKS/);
});

test('business prompts remain prompt-defined instead of selecting business templates', () => {
  assert.equal(detectAppCreationIntent('Build a banking app with accounts, transfers, balances, and transaction history').appType, 'generic');
  assert.equal(detectAppCreationIntent('Create an enrollment app for student records, courses, waitlists, and registrar approvals').appType, 'generic');
});

test('custom folder paths and weather app category detection', () => {
  const customPath = validateWindowsPath('C:\\Projects\\desktop-weather');
  assert.equal(customPath.valid, true);

  const customSpacedPath = validateWindowsPath('C:\\Projects\\desktop weather');
  assert.equal(customSpacedPath.valid, true);

  const weatherIntent = detectAppCreationIntent('create a desktop weather app');
  assert.equal(weatherIntent.isAppCreation, true);
  assert.equal(weatherIntent.appType, 'generic');
});

test('faithful user prompt extraction for diverse domains', () => {
  // 1. Crypto tracker prompt
  const cryptoRes = detectAppCreationIntent('build a crypto portfolio tracker app');
  assert.equal(cryptoRes.isAppCreation, true);
  assert.equal(cryptoRes.appType, 'generic');
  assert.match(cryptoRes.appName, /Crypto Portfolio Tracker/i);
  assert.equal(cryptoRes.domain, 'custom');
  assert.ok(cryptoRes.suggestedFeatures && cryptoRes.suggestedFeatures.length >= 1);

  // 2. Real estate agents prompt with "for"
  const realEstateRes = detectAppCreationIntent('create an app for real estate agents');
  assert.equal(realEstateRes.isAppCreation, true);
  assert.equal(realEstateRes.appType, 'generic');
  assert.match(realEstateRes.appName, /Real Estate Agents/i);
  assert.equal(realEstateRes.domain, 'custom');

  // 3. Recipe manager prompt with "to manage"
  const recipeRes = detectAppCreationIntent('make an app to manage my coffee recipes');
  assert.equal(recipeRes.isAppCreation, true);
  assert.equal(recipeRes.appType, 'generic');
  assert.match(recipeRes.appName, /Coffee Recipe/i);
  assert.equal(recipeRes.domain, 'custom');

  // 4. Employee payroll dashboard
  const payrollRes = detectAppCreationIntent('build an employee payroll dashboard');
  assert.equal(payrollRes.isAppCreation, true);
  assert.equal(payrollRes.appType, 'generic');
  assert.equal(payrollRes.domain, 'custom');
  assert.match(payrollRes.appName, /Employee Payroll Dashboard/i);

  // 5. Code generation produces valid React source code containing the app name and prompt
  const code = generateAppSourceCode(
    'Crypto Portfolio Tracker App',
    'generic',
    'build a crypto portfolio tracker app',
    cryptoRes.suggestedFeatures
  );
  assert.ok(code.includes('export default function CryptoPortfolioTrackerAppView'));
  assert.ok(code.includes('Crypto Portfolio Tracker App'));
  assert.ok(code.includes('import React'));
  assert.ok(code.includes('Crypto Portfolio Tracker App'));
});

test('detectAppCreationIntent correctly handles natural user desire phrasing and direct app names', () => {
  // Expenses with features
  const expenseRes = detectAppCreationIntent('I want an app that tracks expenses with categories and monthly limits');
  assert.equal(expenseRes.isAppCreation, true);
  assert.equal(expenseRes.appType, 'generic');
  assert.match(expenseRes.appName, /Expense/i);
  assert.ok(expenseRes.suggestedFeatures?.some((f) => /categor/i.test(f)));
  assert.ok(expenseRes.suggestedFeatures?.some((f) => /limit/i.test(f)));

  // Sneaker store
  const sneakerRes = detectAppCreationIntent('build a sneaker store');
  assert.equal(sneakerRes.isAppCreation, true);
  assert.equal(sneakerRes.appType, 'generic');
  assert.match(sneakerRes.appName, /Sneaker Store/i);

  // Pet adoption
  const petRes = detectAppCreationIntent('create an app for pet adoption');
  assert.equal(petRes.isAppCreation, true);
  assert.equal(petRes.appType, 'generic');
  assert.match(petRes.appName, /Pet Adoption/i);

  // Water intake & coffee
  const waterRes = detectAppCreationIntent('create an app that helps me track my daily water intake and coffee consumption');
  assert.equal(waterRes.isAppCreation, true);
  assert.equal(waterRes.appType, 'generic');
  assert.match(waterRes.appName, /Water Intake.*Coffee/i);

  // Direct app names without "create" verb
  const calcDirect = detectAppCreationIntent('calculator');
  assert.equal(calcDirect.isAppCreation, false);

  const todoDirect = detectAppCreationIntent('todo list');
  assert.equal(todoDirect.isAppCreation, false);

  const plantRes = detectAppCreationIntent('build a plant care and watering tracker');
  assert.equal(plantRes.isAppCreation, true);
  assert.equal(plantRes.appType, 'generic');

  const podcastRes = detectAppCreationIntent('create a podcast player app');
  assert.equal(podcastRes.isAppCreation, true);
  assert.equal(podcastRes.appType, 'generic');

  // Verify code generation tailoring for sneakers
  const sneakerCode = generateAppSourceCode('Sneaker Store', 'generic', 'build a sneaker store');
  assert.ok(sneakerCode.includes('Sneaker Store'));
  assert.ok(!sneakerCode.includes('Air Jordan 1'));
});

test('buildTailoredRecords preserves prompt clauses without seeded domain records', () => {
  const petRecords = buildTailoredRecords('Pet Adoption App', 'pet', 'create an app for pet adoption');
  assert.ok(petRecords.some((r) => /pet adoption/i.test(r.name)));

  const expenseRecords = buildTailoredRecords('Expenses App', 'finance', 'track expenses with categories and limits');
  assert.ok(expenseRecords.some((r) => /expense|categor|limit/i.test(r.name)));

  const coffeeRecords = buildTailoredRecords('Coffee Roaster Store', 'ecommerce', 'coffee shop and roastery');
  assert.ok(coffeeRecords.some((r) => /coffee|roastery/i.test(r.name)));

  const plantRecords = buildTailoredRecords('Plant Care Tracker', 'plants', 'track plant care and watering');
  assert.ok(plantRecords.some((r) => /plant|watering/i.test(r.name)));

  const carRecords = buildTailoredRecords('Luxury Dealership', 'custom', 'car dealership inventory');
  assert.ok(carRecords.some((r) => /car dealership inventory/i.test(r.name)));
});

test('generateProjectFilesForApp includes valid non-empty file contents for all project artifacts', () => {
  const files = generateProjectFilesForApp('Sneaker Store', 'ecommerce', 'C:\\Projects\\Sneaker-Store');
  const flattened: ProjectFileNode[] = files.flatMap<ProjectFileNode>((f) => (f.children ? f.children : [f]));

  assert.equal(flattened.length, 11);
  for (const file of flattened) {
    assert.ok(file.content && file.content.length > 20, `File ${file.name} must have non-empty content`);
  }

  const appTsx = flattened.find((f) => f.name === 'App.tsx');
  assert.ok(appTsx?.content?.includes('SneakerStoreView'));

  const viewTsx = flattened.find((f) => f.name === 'SneakerStoreView.tsx');
  assert.ok(viewTsx?.content?.includes('Sneaker Store'));

  const indexHtml = flattened.find((f) => f.name === 'index.html');
  assert.ok(indexHtml?.content?.includes('cdn.tailwindcss.com'));

  const mainTsx = flattened.find((f) => f.name === 'main.tsx');
  assert.ok(mainTsx?.content?.includes('RootErrorBoundary'));

  const pkgJson = flattened.find((f) => f.name === 'package.json');
  assert.ok(pkgJson?.content?.includes('"scripts"'));
  assert.ok(pkgJson?.content?.includes('"main": "electron-main.cjs"'));
  assert.ok(pkgJson?.content?.includes('"package:win": "npm run build && electron-builder --win nsis --x64"'));

  assert.ok(flattened.some((f) => f.name === 'index.html'));
  assert.ok(flattened.some((f) => f.name === 'tsconfig.json'));

  const electron = flattened.find((f) => f.name === 'electron-main.cjs');
  assert.ok(electron?.content?.includes('BrowserWindow'));

  const bat = flattened.find((f) => f.name === 'build-win-exe.bat');
  assert.ok(bat?.content?.includes('npm run package:win'));
});

test('auditProjectWorkspace reports project inventory accurately without inventing cloud sync', () => {
  const files = generateProjectFilesForApp('Pet Adoption App', 'pet', 'C:\\Projects\\Pet-Adoption-App');
  const flattened: ProjectFileNode[] = files.flatMap<ProjectFileNode>((f) => (f.children ? f.children : [f]));

  const audit = auditProjectWorkspace(
    'Pet Adoption App',
    'C:\\Projects\\Pet-Adoption-App',
    'pet',
    flattened,
    { provider: 'google-drive', accountEmail: 'dev@example.invalid' },
    undefined,
    { diskVerified: true, filesInventoried: flattened.length, filesVerified: flattened.length, missingPaths: [] },
  );

  assert.equal(audit.isHealthy, true);
  assert.equal(audit.gapCount, 0);
  assert.equal(audit.checks.length, 9);
  assert.equal(audit.filesVerified, flattened.length);
  assert.equal(audit.filesInventoried, flattened.length);
  assert.ok(audit.checks.some((c) => c.name === 'Remote Synchronization' && c.status === 'warning'));
  assert.equal(audit.cloudSyncStatus.provider, 'google-drive');
  assert.equal(audit.cloudSyncStatus.accountEmail, 'dev@example.invalid');
  assert.equal(audit.cloudSyncStatus.synced, false);
  assert.equal(audit.cloudSyncStatus.checksumSha256, '');
});

test('auditProjectWorkspace reports missing project artifacts without claiming to modify them', () => {
  // Pass an incomplete files list missing electron-main.cjs and manifest
  const partialFiles = [
    { name: 'App.tsx', content: 'export default function App() {}' },
    { name: 'AppView.tsx', content: 'export default function AppView() {}' },
    { name: 'types.ts', content: 'export interface AppRecord {}' },
  ];

  const audit = auditProjectWorkspace(
    'Incomplete App',
    'C:\\Projects\\Incomplete-App',
    'generic',
    partialFiles,
    { provider: 'google-drive', accountEmail: 'dev@example.invalid' }
  );

  assert.equal(audit.isHealthy, false, 'Missing dependency configuration is a real audit gap');
  assert.equal(audit.fixedGapsCount, 0, 'A read-only audit must not claim it changed files');
  assert.ok(audit.checks.some((c) => c.status === 'warning' && c.name.includes('Manifest')));
  assert.ok(audit.checks.some((c) => c.status === 'warning' && c.name.includes('Windows Desktop')));
});

test('auditProjectWorkspace inspects an imported Python app without inventing React gaps', () => {
  const audit = auditProjectWorkspace(
    'Tikbalang AV',
    'C:\\Users\\gilof\\Documents\\My Projects\\Tikbalang AV',
    'generic',
    [
      { name: 'main.py', path: 'C:\\Users\\gilof\\Documents\\My Projects\\Tikbalang AV\\main.py', content: 'from core.app import create_app\n' },
      { name: 'requirements.txt', path: 'C:\\Users\\gilof\\Documents\\My Projects\\Tikbalang AV\\requirements.txt', content: 'fastapi\n' },
      { name: 'run_app.bat', path: 'C:\\Users\\gilof\\Documents\\My Projects\\Tikbalang AV\\run_app.bat', content: 'python main.py\n' },
    ],
    { provider: 'google-drive', accountEmail: 'dev@example.invalid' },
    undefined,
    { diskVerified: true, filesInventoried: 3, filesVerified: 3, missingPaths: [] },
  );

  assert.equal(audit.isHealthy, true);
  assert.equal(audit.gapCount, 0);
  assert.equal(audit.filesVerified, 3);
  assert.equal(audit.filesInventoried, 3);
  assert.ok(audit.checks.some((check) => check.name === 'Existing Application Source' && check.status === 'passed'));
  assert.ok(audit.checks.some((check) => check.name === 'Application Entry' && check.details.includes('main.py')));
  assert.ok(!audit.checks.some((check) => /App\.tsx|TypeScript Schema|Primary Component/.test(check.name) && check.status === 'fixed'));
});

test('detectAppCreationIntent accurately differentiates refinement and audit commands from new app creation', () => {
  const refineRes = detectAppCreationIntent('in project refine more and double check for gaps and sync to cloud', true);
  assert.equal(refineRes.isAppCreation, false);

  const continueRefineRes = detectAppCreationIntent('continue: in project refine more and double check for gaps and sync to cloud', true);
  assert.equal(continueRefineRes.isAppCreation, false);

  const auditRes = detectAppCreationIntent('double check for gaps and sync to cloud', true);
  assert.equal(auditRes.isAppCreation, false);

  const syncRes = detectAppCreationIntent('sync to cloud', true);
  assert.equal(syncRes.isAppCreation, false);

  const addFeatRes = detectAppCreationIntent('add dark mode toggle and theme switcher', true);
  assert.equal(addFeatRes.isAppCreation, false);
});

test('buildAppSpec preserves platform, visual direction, and prompt sections', () => {
  const spec = buildAppSpec('Build an Android habit tracker for runners with a bright friendly style, streak cards, reminders, and a weekly progress chart.');

  assert.equal(spec.platform, 'android');
  assert.equal(spec.visualStyle, 'light');
  assert.equal(spec.appType, 'generic');
  assert.equal(spec.layout, 'dashboard');
  assert.ok(spec.hero.description.includes('Android habit tracker'));
  assert.ok(spec.features.includes('Streak Cards'));
  assert.ok(!spec.features.some((feature) => feature.includes(',')), 'Prompt features should render as separate chips');
  assert.ok(spec.sections.some((section) => section.title.includes('Weekly Progress Chart')));
  assert.ok(spec.navigation.includes('Activity'));
});

test('restaurant prompts remain prompt-driven without a POS template', () => {
  const prompt = 'Create a POS system for restaurants that can handle ordering and list of menu items with pictures.';
  const intent = detectAppCreationIntent(prompt, true);
  assert.equal(intent.appType, 'generic');
  assert.ok(intent.suggestedFeatures?.some((feature) => /menu|photo/i.test(feature)));

  const spec = buildAppSpec(prompt, {
    appName: 'Restaurant POS',
    appType: intent.appType,
    features: intent.suggestedFeatures,
  });
  assert.equal(spec.layout, 'dashboard');
  assert.deepEqual(spec.navigation, ['Overview', 'Items', 'Activity', 'Settings']);
  assert.match(spec.hero.primaryAction, /Add/i);
  assert.ok(spec.sections.some((section) => /menu/i.test(section.title)));

  const source = generateAppSourceCode('Restaurant POS', 'generic', prompt, intent.suggestedFeatures);
  assert.match(source, /Menu Items|Pictures/i);
  assert.doesNotMatch(source, /House Smash Burger/);
});

test('business system prompts remain generic and preserve their requested capabilities', () => {
  const cases = [
    ['Build an inventory system for warehouse stock and reorder alerts.'],
    ['Create a student enrollment system with course registration and waitlists.'],
    ['Build a customer support ticketing system with SLA tracking.'],
  ] as const;

  for (const [prompt] of cases) {
    const intent = detectAppCreationIntent(prompt, true);
    assert.equal(intent.appType, 'generic');
    const spec = buildAppSpec(prompt, { appName: intent.appName, appType: intent.appType, features: intent.suggestedFeatures });
    const profile = resolveAppExperience({ appType: spec.appType, title: spec.appName, prompt: spec.prompt, features: spec.features });
    assert.equal(profile.id, 'generic');
    assert.match(spec.hero.primaryAction, /Add/i);
    assert.deepEqual(spec.navigation, ['Overview', 'Items', 'Activity', 'Settings']);
    assert.ok(spec.sections.some((section) => section.title.length > 0));
  }
});

test('unknown user-created systems still get a usable dynamic workflow experience', () => {
  const prompt = 'Build a permit inspection workflow for our city with approvals, field visits, and compliance reports.';
  const profile = resolveAppExperience({
    appType: 'generic',
    title: 'Permit Inspection Workflow',
    prompt,
    features: ['Approvals', 'Field visits', 'Compliance reports'],
  });
  assert.equal(profile.id, 'generic');
  assert.match(profile.entityLabel, /permit inspection/i);
  assert.match(profile.primaryAction, /Add Permit Inspection/i);
  assert.deepEqual(profile.navigation, ['Overview', 'Items', 'Activity', 'Settings']);

  const spec = buildAppSpec(prompt, {
    appName: 'Permit Inspection Workflow',
    appType: 'generic',
    features: ['Approvals', 'Field visits', 'Compliance reports'],
  });
  assert.match(spec.hero.primaryAction, /Permit Inspection|record/i);
  assert.ok(spec.navigation.includes('Items'));
});

test('existing project path validation allows opening arbitrary non-root systems without creating folders', () => {
  assert.equal(validateExistingProjectPath('C:\\Program Files\\CustomerSystem').valid, true);
  assert.equal(validateExistingProjectPath('G:\\My Drive\\Projects\\UnregisteredApp').valid, true);
  assert.equal(validateExistingProjectPath('C:').valid, false);
});

test('app updates change structured preview state instead of becoming preview copy', () => {
  const initial = buildAppSpec('Build a social media app like Facebook', {
    appName: 'Facebook Mini',
    appType: 'social',
    features: ['Feed', 'Posts', 'Messages'],
  });
  const updated = applyAppSpecUpdate(initial, 'add 3 themes option: light, dark, silver');
  assert.equal(updated.showThemeSwitcher, undefined);
  const finalSpec = applyAppSpecUpdate(updated, 'show the themes button');

  assert.deepEqual(finalSpec.themeOptions, ['Light', 'Dark', 'Silver']);
  assert.equal(finalSpec.showThemeSwitcher, true);
  assert.ok(finalSpec.sections.some((section) => section.title === 'Theme selection'));
  assert.ok(!finalSpec.prompt.includes('Update request'));
  assert.ok(!finalSpec.features.some((feature) => /add 3 themes|show the themes/i.test(feature)));

  const legacy = normalizeAppSpec({
    ...initial,
    prompt: 'social media like facebook. Update request: add 3 themes option: light, dark, silver. Update request: show the themes button',
    features: ['Feed', 'add 3 themes option: light, dark, silver', 'show the themes button'],
    sections: [
      ...initial.sections,
      { id: 'legacy', title: 'add 3 themes option: light, dark, silver', description: 'legacy', kind: 'feature', items: [] },
    ],
  });
  assert.equal(legacy.prompt, 'social media like facebook');
  assert.deepEqual(legacy.themeOptions, ['Light', 'Dark', 'Silver']);
  assert.equal(legacy.showThemeSwitcher, true);
  assert.ok(!legacy.features.some((feature) => /add 3 themes|show the themes/i.test(feature)));
});

test('model preview contract updates the blank starter without keyword-specific rendering rules', () => {
  const initial = {
    ...buildAppSpec('New application', {
      appName: 'New Application',
      appType: 'generic',
      features: [],
    }),
    navigation: [],
    sections: [],
    features: [],
    clearScreen: true,
  };
  const updated = extractModelPreviewSpec(initial, '```tagai-preview\n{"appName":"Permit Review","appType":"generic","layout":"form","hero":{"title":"Permit Review","description":"Review permits"},"navigation":["Inbox"],"features":["Approvals"]}\n```');
  assert.ok(updated);
  assert.equal(updated?.appName, 'Permit Review');
  assert.equal(updated?.clearScreen, false);
  assert.deepEqual(updated?.navigation, ['Inbox']);
  assert.deepEqual(updated?.features, ['Approvals']);
});

test('audio prompts remain prompt-driven instead of selecting a karaoke template', () => {
  const prompt = 'Create an mp3 to karaoke converter with vocal removal, lyrics timing, pitch controls, and export.';
  const intent = detectAppCreationIntent(prompt, true);
  assert.equal(intent.appType, 'generic');
  assert.ok(intent.suggestedFeatures?.some((feature) => /vocal|lyrics|audio/i.test(feature)));

  const spec = buildAppSpec(prompt, { appName: 'MP3 to Karaoke Converter', appType: intent.appType, features: intent.suggestedFeatures });
  assert.equal(spec.layout, 'dashboard');
  assert.deepEqual(spec.navigation, ['Overview', 'Items', 'Activity', 'Settings']);
  assert.equal(resolveAppExperience({ appType: spec.appType, title: spec.appName, prompt: spec.prompt }).id, 'generic');
  assert.notEqual(spec.hero.description, 'Operations workspace');
  assert.ok(!spec.hero.description.includes(prompt), 'The raw build prompt must not be rendered as app content');
});

test('unknown user-created apps derive capabilities from their own workflow words', () => {
  const prompt = 'Build a permit inspection workflow with field visits, approvals, compliance reports, and role-based reviewers.';
  const intent = detectAppCreationIntent(prompt, true);
  const spec = buildAppSpec(prompt, { appName: intent.appName, appType: intent.appType, features: intent.suggestedFeatures });
  assert.ok(spec.features.some((feature) => /workflow|approval/i.test(feature)));
  assert.ok(spec.features.some((feature) => /report|export|metric/i.test(feature)));
  assert.ok(!spec.features.some((feature) => /Interactive .* Dashboard|Real-Time Record Search/i.test(feature)));
});

test('imported project profiling recognizes real technology and entry points', () => {
  const profile = inferImportedProjectProfile(
    'ToronBrowser - Copy (2)',
    'C:\\Users\\gilof\\Documents\\My Projects\\ToronBrowser\\ToronBrowser - Copy (2)',
    [
      { relativePath: 'package.json', name: 'package.json', content: '{"name":"toron-browser","main":"electron-main.cjs","description":"Tabbed browser workspace"}' },
      { relativePath: 'electron-main.cjs', name: 'electron-main.cjs', content: 'new BrowserWindow({});' },
      { relativePath: 'src/App.tsx', name: 'App.tsx', content: 'export default function BrowserTabs() { return null; }' },
    ],
    { mode: 'desktop', kind: 'electron', label: 'Electron desktop app', entryPoint: 'electron-main.cjs' },
    { name: 'toron-browser', description: 'Tabbed browser workspace' },
  );
  assert.equal(profile.appType, 'browser');
  assert.equal(profile.platform, 'windows');
  assert.equal(profile.primaryComponentFile, 'src/App.tsx');
  assert.match(profile.technology, /Electron/i);
  assert.equal(profile.appSpec.appName, 'toron-browser');
});

test('prompt transport contract accepts exactly ten thousand characters', () => {
  assert.equal('x'.repeat(MAX_PROMPT_CHARS).length, MAX_PROMPT_CHARS);
  assert.ok(MAX_PROMPT_CHARS >= 10000);
});

test('detectTargetScript resolves explicit script mentions and standard entry points', () => {
  const files = [
    { name: 'main.py', path: 'C:\\Projects\\my-py\\main.py' },
    { name: 'utils.py', path: 'C:\\Projects\\my-py\\utils.py' },
    { name: 'App.tsx', path: 'C:\\Projects\\my-app\\src\\App.tsx' },
  ];

  // Explicit prompt mention
  assert.equal(detectTargetScript('in main.py add a reset function', files), 'main.py');
  assert.equal(detectTargetScript('update utils.py to calculate taxes', files), 'utils.py');
  assert.equal(detectTargetScript('fix App.tsx layout', files), 'App.tsx');

  // Fallback to entry point when not explicitly mentioned
  assert.equal(detectTargetScript('add a new feature', files), 'main.py');

  // Default fallback
  assert.equal(detectTargetScript('build counter', [], 'src/components/MyView.tsx'), 'src/components/MyView.tsx');

  // Imported projects can contain an old root copy and the active component
  // with the same basename. The active source path must win automatically.
  assert.equal(
    detectTargetScript('repair the preview', [
      { name: 'MusicCreatorView.tsx', path: 'C:\\Projects\\music-creator\\MusicCreatorView.tsx' },
      { name: 'src/components/MusicCreatorView.tsx', path: 'C:\\Projects\\music-creator\\src\\components\\MusicCreatorView.tsx' },
    ], 'MusicCreatorView.tsx'),
    'src/components/MusicCreatorView.tsx'
  );

  assert.equal(
    detectTargetScript(
      'Repair imports "react-dates/Calendar.css", "react-leaflet/MapContainer", and "moment" from src/components/MusicCreatorView.tsx.',
      [
        { name: 'src/components/MusicCreatorView.tsx', path: 'C:\\Projects\\music-creator\\src\\components\\MusicCreatorView.tsx' },
      ],
      'src/components/MusicCreatorView.tsx',
    ),
    'src/components/MusicCreatorView.tsx',
  );

  assert.equal(
    detectTargetScript(
      'Fix the current preview in src/components/MusicCreatorView.tsx while removing stale package imports.',
      [
        { name: 'src/components/MusicCreatorView.tsx', path: 'C:\\Projects\\music-creator\\src\\components\\MusicCreatorView.tsx' },
        { name: 'ionControlCenterView.tsx', path: 'C:\\Projects\\music-creator\\react-dates\\ionControlCenterView.tsx' },
      ],
      'react-dates/ionControlCenterView.tsx',
    ),
    'src/components/MusicCreatorView.tsx',
  );
});

test('extractModifiedScript extracts code block and filename from model response', () => {
  const response1 = 'I updated your script:\n```python main.py\n# filename: main.py\ndef main():\n    print("hello")\n```\nDone!';
  const extracted1 = extractModifiedScript(response1);
  assert.ok(extracted1);
  assert.equal(extracted1.filename, 'main.py');
  assert.equal(extracted1.language, 'python');
  assert.ok(extracted1.code.includes('print("hello")'));

  const response2 = 'Here is the component:\n```tsx\n// filename: src/App.tsx\nexport default function App() { return <div>Updated</div>; }\n```\n';
  const extracted2 = extractModifiedScript(response2);
  assert.ok(extracted2);
  assert.equal(extracted2.filename, 'src/App.tsx');
  assert.equal(extracted2.language, 'typescript');
});

test('extractAllModifiedScripts extracts multiple files and skips directory outlines', () => {
  const modelResponse = `Final File Structure Your project directory should now look like this:
\`\`\`src/
src/
├── components/
│   └── TodoNotesView.tsx
\`\`\`

7. Optional: Add Dark Theme You can add a dark theme to your app using Material-UI. Update your theme in src/theme.ts or directly in src/App.tsx:
\`\`\`tsx
import { createTheme } from '@mui/material';
export const theme = createTheme({});
\`\`\`

And apply the theme in src/index.tsx:
\`\`\`tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
\`\`\`
`;

  const extracted = extractAllModifiedScripts(modelResponse, 'TodoNotesView.tsx');
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].filename, 'src/theme.ts');
  assert.equal(extracted[0].language, 'typescript');
  assert.ok(extracted[0].code.includes('createTheme'));
  assert.equal(extracted[1].filename, 'src/index.tsx');
  assert.equal(extracted[1].language, 'typescript');
  assert.ok(extracted[1].code.includes('ReactDOM'));
});

test('extractAllModifiedScripts does not invent generated files for unnamed snippets', () => {
  const response = 'Implementation notes:\n```tsx\nconst example = true;\n```\nDone.';
  const extracted = extractAllModifiedScripts(response, 'src/App.tsx');
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].filename, 'src/App.tsx');
  assert.ok(!extracted.some((script) => /generated-/i.test(script.filename)));
});

test('upsertProjectFileContent correctly places nested files into directory trees', () => {
  const initialFiles = [
    { id: '1', name: 'src', path: 'C:\\Projects\\App\\src', isDir: true, checked: true, children: [
      { id: '2', name: 'App.tsx', path: 'C:\\Projects\\App\\src\\App.tsx', isDir: false, checked: true, content: '// App' },
    ]},
  ];

  const updated = upsertProjectFileContent(initialFiles, 'C:\\Projects\\App', 'src/theme.ts', 'export const theme = {};');
  const srcDir = updated.find((f) => f.name === 'src');
  assert.ok(srcDir);
  assert.ok(srcDir.children);
  assert.equal(srcDir.children.length, 2);
  assert.equal(srcDir.children[1].name, 'theme.ts');
  assert.equal(srcDir.children[1].content, 'export const theme = {};');
});

test('upsertProjectFileContent places new files inside every matching directory level', () => {
  const initialFiles = [
    { id: 'src', name: 'src', path: 'C:\\Projects\\App\\src', isDir: true, checked: true, children: [
      { id: 'components', name: 'components', path: 'C:\\Projects\\App\\src\\components', isDir: true, checked: true, children: [] },
    ] },
  ];
  const updated = upsertProjectFileContent(initialFiles, 'C:\\Projects\\App', 'Projects/App/src/components/NewView.tsx', 'export default function NewView() { return null; }');
  const src = updated.find((node) => node.name === 'src');
  const components = src?.children?.find((node) => node.name === 'components');
  assert.ok(components);
  assert.equal(components.children?.some((node) => node.name === 'NewView.tsx'), true);
});

test('generateProjectReasoning analyzes prompt, modifies script, and outputs preview contract', () => {
  const result = generateProjectReasoning('in main.py add a dark mode toggle and real-time counter', 'llama3.2:3b', {
    projectPath: 'C:\\Projects\\TestApp',
    projectFiles: [
      { name: 'main.py', path: 'C:\\Projects\\TestApp\\main.py', content: 'def run():\n    pass\nif __name__ == "__main__":\n    run()' },
    ],
  });

  assert.ok(result);
  assert.ok(result.text.includes('main.py'));
  assert.ok(result.codeBlock);
  assert.equal(result.codeBlock.filename, 'main.py');
  assert.equal(result.codeBlock.language, 'python');
  assert.ok(result.codeBlock.code.includes('Dark Mode') || result.codeBlock.code.includes('dark_mode'));
  assert.ok(result.appSpec);
  assert.ok(result.appSpec.features.length > 0);
  assert.ok(result.text.includes('```tagai-preview'));
});







test('resolveFullRelativePath strips absolute Windows path instead of nesting', () => {
  const existing = [
    { name: 'App.tsx', path: 'C:\\Projects\\Sim-Check-App\\src\\App.tsx' },
    { name: 'SimCheckAppView.tsx', path: 'C:\\Projects\\Sim-Check-App\\src\\components\\SimCheckAppView.tsx' },
  ];
  const result = resolveFullRelativePath('C:\\Projects\\Sim-Check-App\\src\\components\\SimCheckAppView.tsx', existing);
  assert.equal(result, 'src/components/SimCheckAppView.tsx');
});

test('resolveFullRelativePath strips the selected project prefix from model paths', () => {
  const existing = [
    { name: 'index.html', path: 'C:\\Projects\\Plane-Tracker\\index.html' },
    { name: 'App.tsx', path: 'C:\\Projects\\Plane-Tracker\\src\\App.tsx' },
  ];
  assert.equal(
    resolveFullRelativePath('Projects/Plane-Tracker/src/App.tsx', existing, 'C:\\Projects\\Plane-Tracker'),
    'src/App.tsx',
  );
  assert.equal(
    resolveFullRelativePath('index.html', existing, 'C:\\Projects\\Plane-Tracker'),
    'index.html',
  );
});

test('resolveProjectOutputPath places a new React file beside the active component', () => {
  const existing = [
    { name: 'PlaneTrackerView.tsx', path: 'C:\\Projects\\Plane-Tracker\\src\\components\\PlaneTrackerView.tsx' },
    { name: 'App.tsx', path: 'C:\\Projects\\Plane-Tracker\\src\\App.tsx' },
  ];
  assert.equal(
    resolveProjectOutputPath('NewAIProjectView.tsx', existing, 'C:\\Projects\\Plane-Tracker', 'src/components/PlaneTrackerView.tsx'),
    'src/components/NewAIProjectView.tsx',
  );
});

test('resolveProjectOutputPath preserves the canonical path for an existing basename', () => {
  const existing = [
    { name: 'NewAIProjectView.tsx', path: 'C:\\Projects\\New-AI-Project\\src\\components\\NewAIProjectView.tsx' },
    { name: 'App.tsx', path: 'C:\\Projects\\New-AI-Project\\src\\App.tsx' },
  ];
  assert.equal(
    resolveProjectOutputPath('NewAIProjectView.tsx', existing, 'C:\\Projects\\New-AI-Project', 'src/components/NewAIProjectView.tsx'),
    'src/components/NewAIProjectView.tsx',
  );
  assert.equal(
    resolveProjectOutputPath('C:\\Projects\\New-AI-Project\\NewAIProjectView.tsx', existing, 'C:\\Projects\\New-AI-Project', 'src/components/NewAIProjectView.tsx'),
    'src/components/NewAIProjectView.tsx',
  );
});

test('resolveProjectOutputPath maps truncated model filenames to the canonical target', () => {
  const existing = [
    { name: 'TowerDefenseGameWithUiView.tsx', path: 'C:\\Projects\\tower-defense-game-with-ui\\src\\components\\TowerDefenseGameWithUiView.tsx' },
  ];
  assert.equal(
    resolveProjectOutputPath('werDefenseGameWithUiView.tsx', existing, 'C:\\Projects\\tower-defense-game-with-ui', 'src/components/TowerDefenseGameWithUiView.tsx'),
    'src/components/TowerDefenseGameWithUiView.tsx',
  );
});

test('extractAllModifiedScripts handles drive-letter filenames without nesting', () => {
  const existing = [
    { name: 'App.tsx', path: 'C:\\Projects\\Sim-Check-App\\src\\App.tsx' },
    { name: 'SimCheckAppView.tsx', path: 'C:\\Projects\\Sim-Check-App\\src\\components\\SimCheckAppView.tsx' },
  ];
  const response = '```tsx C:\\Projects\\Sim-Check-App\\src\\components\\SimCheckAppView.tsx\nexport default function X() { return null; }\n```';
  const scripts = extractAllModifiedScripts(response, 'src/components/SimCheckAppView.tsx', existing);
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].filename, 'src/components/SimCheckAppView.tsx');
});

test('extractAllModifiedScripts does not turn npm import paths into project files', () => {
  const response = '```react-dates/Calendar.css\n.calendar { display: grid; }\n```';
  const scripts = extractAllModifiedScripts(response, 'src/components/ExpeditionControlCenterView.tsx');
  assert.equal(scripts.length, 0);
});

test('extractAllModifiedScripts can recover a component from a package-like fence label', () => {
  const response = '```react-dates/ExpeditionControlCenterView.tsx\nimport React from "react";\nexport default function ExpeditionControlCenterView() { return <main />; }\n```';
  const scripts = extractAllModifiedScripts(response, 'src/components/ExpeditionControlCenterView.tsx');
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].filename, 'src/components/ExpeditionControlCenterView.tsx');
});

test('extractAllModifiedScripts ignores malformed dash-prefixed fence filenames', () => {
  const response = '```-exe.bat\n@echo off\necho build\n```';
  const scripts = extractAllModifiedScripts(response, 'src/components/ExpeditionControlCenterView.tsx');
  assert.equal(scripts.length, 0);
});

test('extractAllModifiedScripts recovers inline and unclosed model code fences', () => {
  const response = "```tsx // File: NewAIProjectView.tsx import React, { useState } from 'react';\nexport default function NewAIProjectView() { return <main>Snake</main>; }";
  const scripts = extractAllModifiedScripts(response, 'src/App.tsx');
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].filename, 'src/NewAIProjectView.tsx');
  assert.ok(scripts[0].code.includes("import React, { useState } from 'react';"));
  assert.ok(scripts[0].code.includes('NewAIProjectView'));
});

test('extractAllModifiedScripts does not truncate filenames containing in/to prepositions in preceding prose', () => {
  const response = `The blank preview stub is now upgraded to a full ordering dashboard with retro styling:
OrderingSystem1711261400View.tsx
\`\`\`tsx
import React from 'react';
export default function OrderingSystem1711261400View() { return <main>Diner</main>; }
\`\`\`
`;
  const existing = [
    { name: 'OrderingSystem1711261400View.tsx', path: 'C:\\Projects\\Ordering-System_171126_1400\\src\\components\\OrderingSystem1711261400View.tsx' },
  ];
  const scripts = extractAllModifiedScripts(response, 'src/components/OrderingSystem1711261400View.tsx', existing, 'C:\\Projects\\Ordering-System_171126_1400');
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].filename, 'src/components/OrderingSystem1711261400View.tsx');
});

test('extractAllModifiedScripts strips bare filename header from code block line 1', () => {
  const response = `Here is the updated view:
\`\`\`tsx
src/components/GroceryPOS1811262048View.tsx
import React from 'react';

export default function GroceryPOSView() {
  return <div>POS View</div>;
}
\`\`\``;
  const existing = [
    { name: 'GroceryPOS1811262048View.tsx', path: 'C:\\Projects\\GroceryPOS_181126_2048\\src\\components\\GroceryPOS1811262048View.tsx' },
  ];
  const scripts = extractAllModifiedScripts(response, 'src/components/GroceryPOS1811262048View.tsx', existing, 'C:\\Projects\\GroceryPOS_181126_2048');
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].filename, 'src/components/GroceryPOS1811262048View.tsx');
  assert.ok(!scripts[0].code.startsWith('src/components/'), 'Code must not start with bare filename path');
  assert.ok(scripts[0].code.startsWith("import React from 'react';"), 'Code must start directly with import statement');
});



test('auditProjectWorkspace never reports healthy when disk verification is absent or incomplete', () => {
  const files = [
    { name: 'App.tsx', path: 'src/App.tsx', content: 'export default function App() {}' },
    { name: 'package.json', path: 'package.json', content: '{"scripts":{"build":"vite build"}}' },
  ];
  const unverified = auditProjectWorkspace('App', 'C:\\Projects\\App', 'react', files);
  assert.equal(unverified.diskVerified, false);
  assert.equal(unverified.filesVerified, 0);
  assert.equal(unverified.filesInventoried, 2);
  assert.equal(unverified.isHealthy, false);
  assert.ok(unverified.checks.some((check) => check.name === 'Disk File Verification' && check.status === 'warning'));

  const incomplete = auditProjectWorkspace('App', 'C:\\Projects\\App', 'react', files, undefined, undefined, {
    diskVerified: false,
    filesInventoried: 2,
    filesVerified: 1,
    missingPaths: ['src/App.tsx'],
  });
  assert.equal(incomplete.isHealthy, false);
  assert.equal(incomplete.filesVerified, 1);
  assert.ok(incomplete.checks.some((check) => check.name === 'Disk File Verification' && check.details.includes('src/App.tsx')));
});

import {
  InspectionSection,
  ItemCondition,
} from '../../generated/prisma/enums.js';
import { BAP_CHECKLIST } from './bap-checklist.js';
import {
  allowedConditions,
  computeFitness,
  mainDefectOf,
  type BatteryChecks,
} from './bap-rules.js';

const GOOD_BATTERY: BatteryChecks = {
  battery1: { condition: ItemCondition.B },
  battery2: { condition: ItemCondition.B },
  caseLockedWithChain: true,
};

const allGood = (): Array<{
  section: InspectionSection;
  condition: ItemCondition;
}> =>
  BAP_CHECKLIST.map((item) => ({
    section: item.section,
    condition: ItemCondition.B,
  }));

describe('BAP rules', () => {
  it('has the PT ALN checklist: 12 tools/documents + 50 components with unique codes', () => {
    expect(BAP_CHECKLIST).toHaveLength(62);
    expect(
      BAP_CHECKLIST.filter(
        (i) => i.section === InspectionSection.TOOLS_DOCUMENTS,
      ),
    ).toHaveLength(12);
    expect(new Set(BAP_CHECKLIST.map((i) => i.code)).size).toBe(62);
  });

  it('allows B/R/H/T for tools and B/RM/RB/H for components', () => {
    expect(allowedConditions(InspectionSection.TOOLS_DOCUMENTS)).toEqual([
      'B',
      'R',
      'H',
      'T',
    ]);
    expect(allowedConditions(InspectionSection.CABIN)).toEqual([
      'B',
      'RM',
      'RB',
      'H',
    ]);
  });

  it('is fit when everything is good', () => {
    expect(computeFitness(allGood(), GOOD_BATTERY)).toMatchObject({
      isFitForDispatch: true,
      totalDefects: 0,
    });
  });

  it('a damaged component or a missing tool blocks dispatch; a damaged tool only counts as a defect', () => {
    const items = allGood();
    items[20] = { ...items[20], condition: ItemCondition.RM }; // component
    expect(computeFitness(items, GOOD_BATTERY)).toMatchObject({
      isFitForDispatch: false,
      damagedComponentsCount: 1,
    });

    const missing = allGood();
    missing[0] = { ...missing[0], condition: ItemCondition.H }; // tool
    expect(computeFitness(missing, GOOD_BATTERY)).toMatchObject({
      isFitForDispatch: false,
      missingToolsCount: 1,
    });

    const damagedTool = allGood();
    damagedTool[1] = { ...damagedTool[1], condition: ItemCondition.R };
    expect(computeFitness(damagedTool, GOOD_BATTERY)).toMatchObject({
      isFitForDispatch: true,
      totalDefects: 1,
    });
  });

  it('battery issues (bad battery or no chain) block dispatch', () => {
    expect(
      computeFitness(allGood(), { ...GOOD_BATTERY, caseLockedWithChain: false })
        .isFitForDispatch,
    ).toBe(false);
    expect(
      computeFitness(allGood(), {
        ...GOOD_BATTERY,
        battery2: { condition: ItemCondition.RB },
      }).hasBatteryIssues,
    ).toBe(true);
    expect(computeFitness(allGood(), null).isFitForDispatch).toBe(false);
  });

  it('names the worst finding for the dashboard', () => {
    expect(
      mainDefectOf([{ itemLabel: 'Kaca Spion', condition: ItemCondition.B }]),
    ).toBeNull();
    expect(
      mainDefectOf([
        { itemLabel: 'Kaca Spion', condition: ItemCondition.RM },
        { itemLabel: 'Lampu Rem', condition: ItemCondition.RB },
      ]),
    ).toBe('lampu rem rusak berat');
    expect(
      mainDefectOf([
        { itemLabel: 'Segitiga Pengaman', condition: ItemCondition.H },
      ]),
    ).toBe('segitiga pengaman hilang');
  });
});

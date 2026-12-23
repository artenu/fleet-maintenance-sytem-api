// Generated from fe-fleet-management-system/src/constants/vehicleInspection/vehicleInspectionConstants.ts
// (Form Pengecekan Unit Trucking PT ALN). Codes must stay identical to the FE item ids.
import { InspectionSection } from '../../generated/prisma/enums.js';

export interface ChecklistItem {
  code: string;
  label: string;
  section: InspectionSection;
}

/** 14 tools & documents (KIR for head and chassis) + 50 physical components = 64 items. */
export const BAP_CHECKLIST: readonly ChecklistItem[] = [
  {
    code: 'doc-stnk',
    label: 'STNK Asli',
    section: InspectionSection.TOOLS_DOCUMENTS,
  },
  {
    code: 'doc-kir-card',
    label: 'Kartu Uji Berkala (KIR) Head',
    section: InspectionSection.TOOLS_DOCUMENTS,
  },
  {
    code: 'doc-kir-paper',
    label: 'Kertas Hasil Uji KIR Head',
    section: InspectionSection.TOOLS_DOCUMENTS,
  },
  {
    code: 'doc-chassis-kir-card',
    label: 'Kartu Uji Berkala (KIR) Sasis',
    section: InspectionSection.TOOLS_DOCUMENTS,
  },
  {
    code: 'doc-chassis-kir-paper',
    label: 'Kertas Hasil Uji KIR Sasis',
    section: InspectionSection.TOOLS_DOCUMENTS,
  },
  {
    code: 'doc-stid',
    label: 'Kartu STID Pelabuhan (Tanjung Priok)',
    section: InspectionSection.TOOLS_DOCUMENTS,
  },
  {
    code: 'tool-apar',
    label: 'Tabung Pemadam (APAR)',
    section: InspectionSection.TOOLS_DOCUMENTS,
  },
  {
    code: 'tool-triangle',
    label: 'Segitiga Pengaman Darurat',
    section: InspectionSection.TOOLS_DOCUMENTS,
  },
  {
    code: 'tool-wrench',
    label: 'Kunci Roda Standar Truk',
    section: InspectionSection.TOOLS_DOCUMENTS,
  },
  {
    code: 'tool-jack',
    label: 'Dongkrak Hidrolik Truk (20-30 Ton)',
    section: InspectionSection.TOOLS_DOCUMENTS,
  },
  {
    code: 'tool-helmet',
    label: 'Helm Keselamatan Kerja (APD)',
    section: InspectionSection.TOOLS_DOCUMENTS,
  },
  {
    code: 'tool-vest',
    label: 'Rompi Reflektor Safety',
    section: InspectionSection.TOOLS_DOCUMENTS,
  },
  {
    code: 'tool-ecu',
    label: 'Modul Komputer ECU Truk',
    section: InspectionSection.TOOLS_DOCUMENTS,
  },
  {
    code: 'tool-audio',
    label: 'Head Unit / Audio Tape Hino',
    section: InspectionSection.TOOLS_DOCUMENTS,
  },
  {
    code: 'front-windshield',
    label: 'Kaca Depan (Windshield)',
    section: InspectionSection.FRONT,
  },
  {
    code: 'front-wiper',
    label: 'Wiper & Tabung Air Washer',
    section: InspectionSection.FRONT,
  },
  {
    code: 'front-grill',
    label: 'Grill Depan & Lambang Hino',
    section: InspectionSection.FRONT,
  },
  {
    code: 'front-bumper',
    label: 'Bumper Depan & Lis Bumper',
    section: InspectionSection.FRONT,
  },
  {
    code: 'front-sidemirror',
    label: 'Kaca Spion Depan (Spion Bawah Trotoar)',
    section: InspectionSection.FRONT,
  },
  {
    code: 'r-door',
    label: 'Pintu Kabin Kanan (Handle & Engsel)',
    section: InspectionSection.RIGHT_SIDE,
  },
  {
    code: 'r-window',
    label: 'Kaca Pintu Kanan & Regulator',
    section: InspectionSection.RIGHT_SIDE,
  },
  {
    code: 'r-mirror-main',
    label: 'Kaca Spion Utama Kanan',
    section: InspectionSection.RIGHT_SIDE,
  },
  {
    code: 'r-mirror-convex',
    label: 'Spion Cembung Tambahan Kanan',
    section: InspectionSection.RIGHT_SIDE,
  },
  {
    code: 'r-footstep',
    label: 'Footstep / Tangga Pijakan Kanan',
    section: InspectionSection.RIGHT_SIDE,
  },
  {
    code: 'r-fender',
    label: 'Fender & Spakbor Depan Kanan',
    section: InspectionSection.RIGHT_SIDE,
  },
  {
    code: 'r-fueltank',
    label: 'Tangki Bahan Bakar Solar & Bracket',
    section: InspectionSection.RIGHT_SIDE,
  },
  {
    code: 'r-airtank',
    label: 'Tabung Angin Rem Sisi Kanan',
    section: InspectionSection.RIGHT_SIDE,
  },
  {
    code: 'r-guardrail',
    label: 'Palang Pengaman Samping Kanan (Side Guard)',
    section: InspectionSection.RIGHT_SIDE,
  },
  {
    code: 'l-door',
    label: 'Pintu Kabin Kiri (Handle & Engsel)',
    section: InspectionSection.LEFT_SIDE,
  },
  {
    code: 'l-window',
    label: 'Kaca Pintu Kiri & Regulator',
    section: InspectionSection.LEFT_SIDE,
  },
  {
    code: 'l-mirror-main',
    label: 'Kaca Spion Utama Kiri',
    section: InspectionSection.LEFT_SIDE,
  },
  {
    code: 'l-mirror-convex',
    label: 'Spion Cembung Tambahan Kiri',
    section: InspectionSection.LEFT_SIDE,
  },
  {
    code: 'l-footstep',
    label: 'Footstep / Tangga Pijakan Kiri',
    section: InspectionSection.LEFT_SIDE,
  },
  {
    code: 'l-fender',
    label: 'Fender & Spakbor Depan Kiri',
    section: InspectionSection.LEFT_SIDE,
  },
  {
    code: 'l-airdryer',
    label: 'Filter Air Dryer & Tabung Kiri',
    section: InspectionSection.LEFT_SIDE,
  },
  {
    code: 'l-toolbox',
    label: 'Kotak Box Perkakas Kiri',
    section: InspectionSection.LEFT_SIDE,
  },
  {
    code: 'l-guardrail',
    label: 'Palang Pengaman Samping Kiri (Side Guard)',
    section: InspectionSection.LEFT_SIDE,
  },
  {
    code: 'cab-dashboard',
    label: 'Dashboard & Panel Instrumen Spedometer',
    section: InspectionSection.CABIN,
  },
  {
    code: 'cab-steering',
    label: 'Roda Kemudi (Setir) & Klakson',
    section: InspectionSection.CABIN,
  },
  {
    code: 'cab-pedals',
    label: 'Pedal Gas, Rem, dan Kopling',
    section: InspectionSection.CABIN,
  },
  {
    code: 'cab-shifter',
    label: 'Tuas Persneling & Rem Tangan (Handbrake)',
    section: InspectionSection.CABIN,
  },
  {
    code: 'cab-driverseat',
    label: 'Kursi Supir (Jok) & Sabuk Pengaman (Seatbelt)',
    section: InspectionSection.CABIN,
  },
  {
    code: 'cab-passengerseat',
    label: 'Kursi Kernet & Ranjang Area Istirahat',
    section: InspectionSection.CABIN,
  },
  {
    code: 'cab-rearwindow',
    label: 'Kaca Dinding Belakang Kabin',
    section: InspectionSection.CABIN,
  },
  {
    code: 'light-head',
    label: 'Lampu Utama Dekat & Jauh (Headlamp)',
    section: InspectionSection.LIGHTS,
  },
  {
    code: 'light-fog',
    label: 'Lampu Kabut Depan (Fog Lamp)',
    section: InspectionSection.LIGHTS,
  },
  {
    code: 'light-turn-f',
    label: 'Lampu Sein Depan (Kanan & Kiri)',
    section: InspectionSection.LIGHTS,
  },
  {
    code: 'light-turn-r',
    label: 'Lampu Sein Belakang (Kepala & Sasis)',
    section: InspectionSection.LIGHTS,
  },
  {
    code: 'light-brake',
    label: 'Lampu Rem Belakang (Kepala & Sasis)',
    section: InspectionSection.LIGHTS,
  },
  {
    code: 'light-reverse',
    label: 'Lampu Mundur & Buzzer Alarm Mundur',
    section: InspectionSection.LIGHTS,
  },
  {
    code: 'light-interior',
    label: 'Lampu Plafon / Interior Kabin',
    section: InspectionSection.LIGHTS,
  },
  {
    code: 'light-rotary',
    label: 'Lampu Hazard / Lampu Rotary Atap',
    section: InspectionSection.LIGHTS,
  },
  {
    code: 'ch-5thwheel',
    label: 'Meja Coupler 5th Wheel & Tuas Rilis',
    section: InspectionSection.CHASSIS,
  },
  {
    code: 'ch-kingpin',
    label: 'Kingpin Sasis Trailer',
    section: InspectionSection.CHASSIS,
  },
  {
    code: 'ch-frame',
    label: 'Rangka Balok Utama Sasis (Main Beam)',
    section: InspectionSection.CHASSIS,
  },
  {
    code: 'ch-landinggear',
    label: 'Kaki Penyangga Sasis (Landing Gear Kanan & Kiri)',
    section: InspectionSection.CHASSIS,
  },
  {
    code: 'ch-landinghandle',
    label: 'Engkol / Tuas Pemutar Landing Gear',
    section: InspectionSection.CHASSIS,
  },
  {
    code: 'ch-pin-front',
    label: 'Pin Lock Kontainer Depan (Kanan & Kiri)',
    section: InspectionSection.CHASSIS,
  },
  {
    code: 'ch-pin-rear',
    label: 'Pin Lock Kontainer Belakang (Kanan & Kiri)',
    section: InspectionSection.CHASSIS,
  },
  {
    code: 'ch-pin-mid',
    label: 'Pin Lock Kontainer Tengah (Khusus Sasis 40ft)',
    section: InspectionSection.CHASSIS,
  },
  {
    code: 'ch-mudguard',
    label: 'Spakbor & Karpet Lumpur Sasis (Mud Guard)',
    section: InspectionSection.CHASSIS,
  },
  {
    code: 'ch-spiralhose',
    label: 'Selang Spiral Angin Rem & Kabel Socket Trailer',
    section: InspectionSection.CHASSIS,
  },
  {
    code: 'ch-bumper',
    label: 'Bumper Belakang Sasis & Stiker Reflektor',
    section: InspectionSection.CHASSIS,
  },
  {
    code: 'ch-fuelcap',
    label: 'Tutup Tangki Solar (Kencang & Anti-Bocor)',
    section: InspectionSection.CHASSIS,
  },
];

export const BAP_CHECKLIST_BY_CODE: ReadonlyMap<string, ChecklistItem> =
  new Map(BAP_CHECKLIST.map((item) => [item.code, item]));

// ocr-model.js: the gzipped Turkish model (see assets.ts).
import turGz from '@tesseract.js-data/tur/4.0.0_best_int/tur.traineddata.gz';
import { provideModel } from './assets.js';

provideModel(turGz);

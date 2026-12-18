import { Request, Response, NextFunction } from 'express';

import {
  getMetadataStats,
  getMissingMetadata,
  getMetadataReview,
} from '../services/metadata.service';

export async function metadataStats(
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const result = await getMetadataStats();

    return res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

export async function missingMetadata(
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const result = await getMissingMetadata();

    return res.json({
      success: true,
      count: result.length,
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

export async function metadataReview(
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const result = await getMetadataReview();

    return res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}
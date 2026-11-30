import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { env } from '../config/env.js';
import { internal, invalidState, isAppError } from './errors.js';

export interface UploadedPhoto {
  url: string;
  publicId: string;
}

function configuredClient() {
  const cloudName = env.CLOUDINARY_CLOUD_NAME;
  const apiKey = env.CLOUDINARY_API_KEY;
  const apiSecret = env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) {
    throw invalidState(
      'Student photo uploads are not configured. Add the CLOUDINARY_* values to the server environment.',
    );
  }
  cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret, secure: true });
  return cloudinary;
}

/** Uploads a validated data URL; the API secret never leaves the server. */
export async function uploadPhotoToCloudinary(
  dataUrl: string,
  schoolId: string,
  studentId: string,
): Promise<UploadedPhoto> {
  const client = configuredClient();
  try {
    const result: UploadApiResponse = await client.uploader.upload(dataUrl, {
      resource_type: 'image',
      folder: 'marksmint/student-photos',
      public_id: `${schoolId}-${studentId}`,
      overwrite: true,
      unique_filename: false,
    });
    return { url: result.secure_url, publicId: result.public_id };
  } catch (error) {
    if (isAppError(error)) throw error;
    throw internal('The photo could not be uploaded. Please try again.');
  }
}

/** Best-effort cleanup: a missing remote asset must not block clearing the database row. */
export async function deletePhotoFromCloudinary(publicId: string | null): Promise<void> {
  if (!publicId) return;
  const client = configuredClient();
  try {
    await client.uploader.destroy(publicId, { invalidate: true, resource_type: 'image' });
  } catch {
    // Ignore remote cleanup failures; the stored reference is being cleared regardless.
  }
}

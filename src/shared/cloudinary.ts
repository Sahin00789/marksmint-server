import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { env } from '../config/env.js';
import { internal, invalidState, isAppError } from './errors.js';

export interface UploadedImage {
  url: string;
  publicId: string;
}

/**
 * Delivery transformations are added to the stored URL. They keep images
 * reasonably sized without forcing a format change, which older PDF renderers
 * do not always support.
 */
const OPTIMISED_DELIVERY = 'c_limit,w_1200,q_auto';
const LOGO_DELIVERY = 'c_limit,w_800,q_auto';

function configuredClient() {
  const cloudName = env.CLOUDINARY_CLOUD_NAME;
  const apiKey = env.CLOUDINARY_API_KEY;
  const apiSecret = env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) {
    throw invalidState(
      'Image uploads are not configured. Add the CLOUDINARY_* values to the server environment.',
    );
  }
  cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret, secure: true });
  return cloudinary;
}

/** Joins the configured root folder with safe, non-empty path segments. */
function assetFolder(...segments: string[]): string {
  return [env.CLOUDINARY_FOLDER, ...segments]
    .map((segment) => segment.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
}

async function uploadImage(
  dataUrl: string,
  options: { folder: string; publicId: string; transformation: string },
): Promise<UploadedImage> {
  const client = configuredClient();
  try {
    const result: UploadApiResponse = await client.uploader.upload(dataUrl, {
      resource_type: 'image',
      folder: options.folder,
      public_id: options.publicId,
      overwrite: true,
      unique_filename: false,
      invalidate: true,
    });
    // Cloudinary's upload options do not add delivery transformations to the
    // returned URL. Insert one so browsers fetch an appropriately sized image.
    const url = result.secure_url.replace(
      '/image/upload/',
      `/image/upload/${options.transformation}/`,
    );
    return { url, publicId: result.public_id };
  } catch (error) {
    if (isAppError(error)) throw error;
    throw internal('The image could not be uploaded. Please try again.');
  }
}

/** Student photos live under marksmint/students/<school>/<student>. */
export async function uploadStudentPhotoToCloudinary(
  dataUrl: string,
  schoolId: string,
  studentId: string,
): Promise<UploadedImage> {
  return uploadImage(dataUrl, {
    folder: assetFolder('students', schoolId),
    publicId: studentId,
    transformation: OPTIMISED_DELIVERY,
  });
}

/** User photos and signatures live under marksmint/users/<school>/<user>-<kind>. */
export async function uploadUserImageToCloudinary(
  dataUrl: string,
  schoolId: string,
  userId: string,
  kind: 'photo' | 'signature',
): Promise<UploadedImage> {
  return uploadImage(dataUrl, {
    folder: assetFolder('users', schoolId),
    publicId: `${userId}-${kind}`,
    transformation: OPTIMISED_DELIVERY,
  });
}

/** School logos live under marksmint/schools/<school>/logo. */
export async function uploadSchoolLogoToCloudinary(
  dataUrl: string,
  schoolId: string,
): Promise<UploadedImage> {
  return uploadImage(dataUrl, {
    folder: assetFolder('schools', schoolId),
    publicId: 'logo',
    transformation: LOGO_DELIVERY,
  });
}

/** Best-effort cleanup: a missing remote asset must not block clearing the database row. */
export async function deleteImageFromCloudinary(publicId: string | null): Promise<void> {
  if (!publicId) return;
  try {
    const client = configuredClient();
    await client.uploader.destroy(publicId, { invalidate: true, resource_type: 'image' });
  } catch {
    // Ignore remote cleanup failures; the stored reference is being cleared regardless.
  }
}
